from __future__ import annotations

import io
import math
import sys
import time
from datetime import UTC, date, datetime, timedelta
from datetime import time as dt_time
from pathlib import Path
from typing import Annotated, Any

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import case, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from fuel_analytics.analytics.cng.engine import (
    compute_ewma_series,
    compute_robust_spc_bounds,
    compute_tabular_cusum_upper,
    winsorize_series_for_memory_filters,
)
from fuel_analytics.analytics.common.benford import evaluate_benford_law
from fuel_analytics.analytics.common.fleet_intelligence import (
    classify_vehicle_action_attribution,
    compute_carbon_impact,
    compute_seasonal_fleet_waves,
    detect_chronic_peer_outliers,
    detect_tank_envelope_violations,
)
from fuel_analytics.analytics.orchestrator import AnalyticsOrchestratorService
from fuel_analytics.api.schemas import (
    AnalysisSummarySchema,
    AnomalyItemSchema,
    AnomalyWorkbenchSummaryResponse,
    BenfordReportSchema,
    CarbonImpactSchema,
    ColumnMappingSchema,
    DieselTimelinePointSchema,
    DiffSampleSchema,
    ExecutiveIntelligenceResponse,
    FleetCommandCenterResponse,
    FleetCommandVehicleSchema,
    IngestionBatchHistorySchema,
    IngestionResponseSchema,
    MonthlyFuelPointSchema,
    OverviewKpiResponse,
    PaginatedResponse,
    PassengerEfficiencySummarySchema,
    PeerBenchmarkFindingSchema,
    QuarantineItemSchema,
    RecentRefuelItemSchema,
    ReconciliationItemSchema,
    SeasonalWavePointSchema,
    SeedDatasetRequest,
    SeedDatasetResponse,
    ShapItemSchema,
    SheetDetectionSchema,
    SmartImportReportSchema,
    SpcPointSchema,
    StationHourCellSchema,
    StorageInfoSchema,
    TankEnvelopeFindingSchema,
    Vehicle360DossierResponse,
    VehicleActionAttributionSchema,
    VehicleDieselTimelineResponse,
    VehicleDriverItemSchema,
    VehicleRouteItemSchema,
    VehicleSchema,
    VehicleSpcSeriesResponse,
    VehicleWorkbenchRankSchema,
    WorkspaceExcelFileSchema,
)
from fuel_analytics.core.config import get_settings
from fuel_analytics.core.exceptions import EntityNotFoundError, IngestionFileError
from fuel_analytics.db.models import (
    AnomalyDetection,
    CngTransaction,
    DieselTransaction,
    ForensicBenfordReport,
    IngestionBatch,
    QuarantineRecord,
    Vehicle,
    VehicleDriverSummary,
    VehicleOperationalProfile,
    VehicleReconciliationLog,
    VehicleRouteSummary,
)
from fuel_analytics.db.session import checkpoint_sqlite_wal, get_db_session
from fuel_analytics.domain.enums import (
    AnomalySeverity,
    FuelType,
    QuarantineSeverity,
    SourceFileType,
)
from fuel_analytics.ingestion.pipeline import IngestionPipelineService
from fuel_analytics.ingestion.smart_sync import SmartExcelSyncService
from fuel_analytics.ingestion.synthetic_generator import generate_synthetic_fleet_bundle

router = APIRouter(prefix="/api/v1", tags=["Faz-1 Filo Yakıt Analitiği"])

DbSessionDep = Annotated[AsyncSession, Depends(get_db_session)]


def _parse_vehicle_ids(raw_csv: str | None) -> list[int]:
    if not raw_csv:
        return []
    out: list[int] = []
    for part in raw_csv.split(","):
        p = part.strip()
        if p.isdigit():
            out.append(int(p))
    return out


def _extract_anomaly_date(a: AnomalyDetection) -> date | None:
    ctx = a.context_json or {}
    raw = ctx.get("refuel_date") or ctx.get("refuel_timestamp")
    if not raw:
        return None
    try:
        return date.fromisoformat(str(raw)[:10])
    except ValueError:
        return None


def _is_anomaly_in_window(
    a: AnomalyDetection, start_date: date | None, end_date: date | None
) -> bool:
    if start_date is None and end_date is None:
        return True
    d = _extract_anomaly_date(a)
    if d is None:
        return True
    if start_date is not None and d < start_date:
        return False
    if end_date is not None and d > end_date:
        return False
    return True


def _diesel_ts_bounds(
    start_date: date | None,
    end_date: date | None,
) -> tuple[datetime | None, datetime | None]:
    """İndeksli B-tree taraması için tarih aralığını UTC [başlangıç, hariç bitiş) aralığına çevirir."""
    start_dt = (
        datetime.combine(start_date, dt_time.min, tzinfo=UTC) if start_date is not None else None
    )
    end_dt_excl = (
        datetime.combine(end_date + timedelta(days=1), dt_time.min, tzinfo=UTC)
        if end_date is not None
        else None
    )
    return start_dt, end_dt_excl


async def _get_global_date_bounds(session: AsyncSession) -> tuple[date | None, date | None]:
    c_row = (
        await session.execute(
            select(func.min(CngTransaction.refuel_date), func.max(CngTransaction.refuel_date))
        )
    ).one()
    d_row = (
        await session.execute(
            select(
                func.min(DieselTransaction.refuel_timestamp),
                func.max(DieselTransaction.refuel_timestamp),
            )
        )
    ).one()
    mins: list[date] = []
    maxs: list[date] = []
    for raw_min in (c_row[0], d_row[0]):
        if raw_min is not None:
            if isinstance(raw_min, datetime):
                mins.append(raw_min.date())
            elif isinstance(raw_min, date):
                mins.append(raw_min)
            else:
                mins.append(date.fromisoformat(str(raw_min)[:10]))
    for raw_max in (c_row[1], d_row[1]):
        if raw_max is not None:
            if isinstance(raw_max, datetime):
                maxs.append(raw_max.date())
            elif isinstance(raw_max, date):
                maxs.append(raw_max)
            else:
                maxs.append(date.fromisoformat(str(raw_max)[:10]))
    return (min(mins) if mins else None, max(maxs) if maxs else None)


def _compute_dynamic_benfords_sync(
    cng_vols: list[float],
    diesel_pairs: list[tuple[str, float]],
    fuel_filter: FuelType | None = None,
) -> list[BenfordReportSchema]:
    reports = []
    if fuel_filter in (None, FuelType.CNG) and cng_vols:
        reports.append(
            evaluate_benford_law(
                np.array(cng_vols, dtype=np.float64),
                fuel_type=FuelType.CNG,
                scope_type="FLEET",
                scope_name="Tüm CNG Filosu",
            )
        )
    if fuel_filter in (None, FuelType.DIESEL) and diesel_pairs:
        all_d = np.array([v for _, v in diesel_pairs], dtype=np.float64)
        reports.append(
            evaluate_benford_law(
                all_d,
                fuel_type=FuelType.DIESEL,
                scope_type="FLEET",
                scope_name="Tüm Motorin Filosu",
            )
        )
        by_st: dict[str, list[float]] = {}
        for st, val in diesel_pairs:
            by_st.setdefault(st, []).append(val)
        for st in sorted(by_st.keys()):
            reports.append(
                evaluate_benford_law(
                    np.array(by_st[st], dtype=np.float64),
                    fuel_type=FuelType.DIESEL,
                    scope_type="STATION",
                    scope_name=st,
                    min_sample_size=20,
                )
            )
    reports.sort(key=lambda r: (not r.is_manipulated_suspect, r.scope_type, r.scope_name))
    return [
        BenfordReportSchema(
            id=idx + 1,
            fuel_type=r.fuel_type.value,
            scope_type=r.scope_type,
            scope_name=r.scope_name,
            sample_size=r.sample_size,
            observed_freq=r.observed_freq,
            expected_freq=r.expected_freq,
            observed_counts=r.observed_counts,
            chi2_stat=r.chi2_stat,
            p_value=r.p_value,
            mad_value=r.mad_value,
            conformity_status=r.conformity_status.value,
            is_manipulated_suspect=r.is_manipulated_suspect,
            report_tr=r.report_tr,
        )
        for idx, r in enumerate(reports)
    ]


def _build_vehicle_inspection_verdict(
    fuel_type: FuelType,
    avg_metric: float,
    v_anoms: list[AnomalyDetection],
    tx_count: int = 0,
    reference_end_date: date | None = None,
) -> tuple[str, float, list[str], str, list[str]]:
    """
    Ölçek ve inceleme penceresi (1 hafta, 1 ay, 9 ay) uzunluğuna göre kendi kendini
    kalibre eden birleşik araç karar motoru:
      - Kısa pencerelerde veya son 14 gündeki aktif çoklu-algoritma sinyallerinde hızlıca uyarır.
      - Uzun (ör. 9 aylık / 240 ikmallik) dönemlerde aylar önce yaşanmış 1-2 tekil sapmayı
        yanlış alarm ('İnceleme Önerisi') yapmak yerine 'Önleyici İzleme' (WATCHLIST) olarak sınıflar;
        yalnızca kronik (%4.5+ oranlı) veya güncel aktif sapmaları servise yönlendirir.
    """
    if not v_anoms:
        return (
            "NORMAL",
            0.0,
            [],
            "Seçili dönemde tüm istatistiksel ve yapay zekâ kontrolleri normal sınırlar içinde.",
            [],
        )

    distinct_rules: list[str] = []
    seen_r: set[str] = set()
    max_tx_consensus = 0
    multi_consensus_tx_cnt = 0
    max_risk = 0.0
    total_excess = 0.0
    has_critical = False

    anom_dates: list[date] = []
    for a in v_anoms:
        d_val = _extract_anomaly_date(a)
        if d_val is not None:
            anom_dates.append(d_val)
        c_len = len(a.triggered_rules_json)
        if c_len >= 2:
            multi_consensus_tx_cnt += 1
        if c_len > max_tx_consensus:
            max_tx_consensus = c_len
        if a.ml_risk_score > max_risk:
            max_risk = a.ml_risk_score
        total_excess += float(a.estimated_excess_fuel or 0.0)
        if a.severity == AnomalySeverity.CRITICAL.value:
            has_critical = True
        for r in a.triggered_rules_json:
            if r not in seen_r:
                seen_r.add(r)
                distinct_rules.append(r)

    eff_end = reference_end_date or (max(anom_dates) if anom_dates else None)
    recent_cutoff = (eff_end - timedelta(days=14)) if eff_end is not None else None
    recent_anoms = [
        a
        for a in v_anoms
        if recent_cutoff is not None
        and (ad := _extract_anomaly_date(a)) is not None
        and ad >= recent_cutoff
    ]
    recent_max_cons = max((len(a.triggered_rules_json) for a in recent_anoms), default=0)
    recent_has_crit = any(a.severity == AnomalySeverity.CRITICAL.value for a in recent_anoms)
    recent_rules = {r for a in recent_anoms for r in a.triggered_rules_json}

    eff_tx = max(tx_count, len(v_anoms), 1)
    if eff_tx >= 30:
        chronic_min_cnt = max(4, math.ceil(0.06 * eff_tx))
        min_multi_cnt = max(3, math.ceil(0.03 * eff_tx))
        is_chronic_in_window = (
            len(v_anoms) >= chronic_min_cnt and multi_consensus_tx_cnt >= min_multi_cnt
        )
        is_active_recent = (
            len(recent_anoms) >= 3
            or (recent_has_crit and recent_max_cons >= 4)
            or (
                recent_has_crit
                and "POISSON_RAPID_REFUEL" in recent_rules
                and len(recent_anoms) >= 2
            )
        )
    else:
        chronic_min_cnt = max(2, math.ceil(0.08 * eff_tx))
        is_chronic_in_window = len(v_anoms) >= chronic_min_cnt and multi_consensus_tx_cnt >= 2
        is_active_recent = (
            len(recent_anoms) >= 2
            or (recent_has_crit and recent_max_cons >= 3)
            or (recent_has_crit and "POISSON_RAPID_REFUEL" in recent_rules)
        )

    if eff_tx >= 60 and len(v_anoms) <= 2 and multi_consensus_tx_cnt == 0 and not is_active_recent:
        return (
            "NORMAL",
            round(min(22.0, max_risk * 20.0), 1),
            distinct_rules,
            "Seçili uzun dönemdeki tekil sapma istatistiksel olarak olağan sınırlar içinde kaldı.",
            [],
        )

    anom_rate = len(v_anoms) / eff_tx
    multi_rate = multi_consensus_tx_cnt / eff_tx
    algo_ratio = min(1.0, len(distinct_rules) / 5.0)
    rate_factor = min(1.0, max(anom_rate / 0.12, multi_rate / 0.06))
    recency_factor = (
        min(1.0, len(recent_anoms) / 3.0) if is_active_recent else (0.35 if recent_anoms else 0.0)
    )
    consensus_pct = round(
        min(
            99.0,
            (0.35 * max_risk + 0.25 * algo_ratio + 0.25 * rate_factor + 0.15 * recency_factor)
            * 100.0,
        ),
        1,
    )

    has_physical_overfill = "TANK_CAPACITY_OVERFILL" in seen_r
    has_chronic_peer = "CHRONIC_PEER_OUTLIER" in seen_r
    night_only_signal = (
        seen_r.issubset({"NIGHT_OUT_OF_HOURS_REFUEL", "ISOLATION_FOREST_OUTLIER"})
        and total_excess <= 0.0
    )

    is_recommended = (not night_only_signal) and (
        has_physical_overfill
        or has_chronic_peer
        or (
            len(distinct_rules) >= 2
            and (max_tx_consensus >= 2 or has_critical)
            and (is_active_recent or is_chronic_in_window)
        )
    )
    status = "INSPECTION_RECOMMENDED" if is_recommended else "WATCHLIST"

    reasons: list[str] = []
    if fuel_type == FuelType.CNG:
        reasons.append(
            f"İncelenen {eff_tx} dolumun {len(v_anoms)} tanesinde aracın olağan tüketim düzenini aşan toplam +{total_excess:.1f} m³ fazla yakıt sarfiyatı görüldü."
        )
        if "CHRONIC_PEER_OUTLIER" in seen_r:
            reasons.append(
                "Aynı marka/model emsal otobüslerle kıyaslandığında dönem boyunca kronik olarak yüksek yakıt tüketimi (m³/100 km) saptandı."
            )
        if "SPC_3SIGMA_BREACH" in seen_r or "ROBUST_MAD_OUTLIER" in seen_r:
            reasons.append(
                f"Gidilen kilometreye kıyasla tek seferde aracın kendi normal ortalamasının ({avg_metric:.1f} m³/100km) belirgin üzerinde yüksek yakıt tüketimi oluştu."
            )
        if "EWMA_CREEPING_DRIFT" in seen_r or "CUSUM_PERSISTENT_SHIFT" in seen_r:
            reasons.append(
                "Tek seferlik bir sıçramadan ziyade, son dolumlarda kademeli ve sürekli biçimde yükselen bir yakıt tüketim eğilimi saptandı."
            )
        if "ISOLATION_FOREST_OUTLIER" in seen_r:
            reasons.append(
                "Alınan gaz miktarı ile kat edilen mesafe arasındaki denge, aracın ve filonun olağan seyriyle örtüşmüyor."
            )
        action = (
            "Enjektör, regülatör basıncı ve gaz sızdırmazlık kontrolü ile pompa ikmal fişlerinin çapraz doğrulaması önerilir."
            if is_recommended
            else "Önleyici İzleme: Tüketim farkı şimdilik sınırlı düzeyde; gelecek dolumlarda tekrarlanıp tekrarlanmadığı izlenmeli."
        )
    else:
        reasons.append(
            f"İncelenen {eff_tx} işlemin {len(v_anoms)} tanesinde olağan dolum düzeninin dışında toplam +{total_excess:.1f} L fazla motorin alımı görüldü."
        )
        if "TANK_CAPACITY_OVERFILL" in seen_r:
            reasons.append(
                "Tek fişte veya 60 dakika içinde aracın kendi fiziksel depo kapasitesini aşan motorin kaydı saptandı."
            )
        if "POISSON_RAPID_REFUEL" in seen_r:
            reasons.append(
                "Normal bir seferde deponun bitmesi beklenmeyecek kadar kısa aralıkla (< 6 saat) peş peşe yüksek litreli dolum yapıldı."
            )
        if "NIGHT_OUT_OF_HOURS_REFUEL" in seen_r:
            reasons.append(
                "Standart sefer saatleri dışında (gece 00:00–05:00 aralığında) yakıt alımı gerçekleştirildi."
            )
        if "EWMA_FREQUENCY_DRIFT" in seen_r:
            reasons.append(
                "Aracın kendi geçmiş düzenine kıyasla istasyona giriş sıklığı ve saatlik yakıt çekiş hızı belirgin biçimde arttı."
            )
        elif "STATION_EXCESS_VOLUME" in seen_r:
            reasons.append(
                "Aracın kendi olağan dolum düzeninin üzerinde yüksek hacimli alım saptandı."
            )
        action = (
            "İstasyon pompa fişi, taşıt tanıma kaydı ve depo/şoför vardiya kayıtlarının çapraz kontrolü önerilir."
            if is_recommended
            else "Önleyici İzleme: Süre veya saat farkı tekil düzeyde kaldı; gelecek dolumlarla birlikte takip edilmeli."
        )

    return status, consensus_pct, distinct_rules, action.strip(), reasons


@router.get("/health")
async def health_check(session: DbSessionDep) -> dict[str, str]:
    await session.execute(select(1))
    return {"status": "healthy", "service": "fuel-analytics-phase1"}


@router.get("/overview", response_model=OverviewKpiResponse)
async def get_dashboard_overview(
    session: DbSessionDep,
    start_date: date | None = None,
    end_date: date | None = None,
) -> OverviewKpiResponse:
    """Tüm KPI metriklerini seçili tarih aralığına (veya tüm döneme) göre SQL agregasyonlarıyla döner."""
    min_dt, max_dt = await _get_global_date_bounds(session)
    is_windowed = start_date is not None or end_date is not None

    v_row = (
        await session.execute(
            select(
                func.count(Vehicle.id).label("total"),
                func.sum(case((Vehicle.fuel_type == FuelType.CNG.value, 1), else_=0)).label("cng"),
                func.sum(case((Vehicle.fuel_type == FuelType.DIESEL.value, 1), else_=0)).label(
                    "diesel"
                ),
                func.avg(Vehicle.data_quality_score).label("avg_q"),
            )
        )
    ).one()

    dsl_start_dt, dsl_end_dt_excl = _diesel_ts_bounds(start_date, end_date)
    cng_cnt_stmt = select(func.count(CngTransaction.id))
    dsl_cnt_stmt = select(func.count(DieselTransaction.id))
    if start_date is not None and dsl_start_dt is not None:
        cng_cnt_stmt = cng_cnt_stmt.where(CngTransaction.refuel_date >= start_date)
        dsl_cnt_stmt = dsl_cnt_stmt.where(DieselTransaction.refuel_timestamp >= dsl_start_dt)
    if end_date is not None and dsl_end_dt_excl is not None:
        cng_cnt_stmt = cng_cnt_stmt.where(CngTransaction.refuel_date <= end_date)
        dsl_cnt_stmt = dsl_cnt_stmt.where(DieselTransaction.refuel_timestamp < dsl_end_dt_excl)

    cng_tx_cnt = int((await session.execute(cng_cnt_stmt)).scalar_one() or 0)
    diesel_tx_cnt = int((await session.execute(dsl_cnt_stmt)).scalar_one() or 0)

    q_row = (
        await session.execute(
            select(
                func.count(QuarantineRecord.id).label("total"),
                func.sum(
                    case(
                        (QuarantineRecord.severity == QuarantineSeverity.REJECTED.value, 1), else_=0
                    )
                ).label("rej"),
                func.sum(
                    case(
                        (QuarantineRecord.severity == QuarantineSeverity.ISOLATED_WARNING.value, 1),
                        else_=0,
                    )
                ).label("warn"),
            )
        )
    ).one()

    dup_plates = int(
        (
            await session.execute(
                select(func.count(func.distinct(VehicleReconciliationLog.plate_number))).where(
                    VehicleReconciliationLog.is_duplicate_plate.is_(True)
                )
            )
        ).scalar_one()
        or 0
    )

    anom_stmt = select(
        func.sum(case((AnomalyDetection.engine_type == FuelType.CNG.value, 1), else_=0)).label(
            "cng_a"
        ),
        func.sum(case((AnomalyDetection.engine_type == FuelType.DIESEL.value, 1), else_=0)).label(
            "diesel_a"
        ),
        func.sum(
            case((AnomalyDetection.severity == AnomalySeverity.CRITICAL.value, 1), else_=0)
        ).label("crit_a"),
        func.sum(
            case(
                (
                    AnomalyDetection.engine_type == FuelType.CNG.value,
                    AnomalyDetection.estimated_excess_fuel,
                ),
                else_=0.0,
            )
        ).label("ex_cng"),
        func.sum(
            case(
                (
                    AnomalyDetection.engine_type == FuelType.DIESEL.value,
                    AnomalyDetection.estimated_excess_fuel,
                ),
                else_=0.0,
            )
        ).label("ex_diesel"),
    )
    if is_windowed:
        cng_sub = select(CngTransaction.id)
        dsl_sub = select(DieselTransaction.id)
        if start_date is not None and dsl_start_dt is not None:
            cng_sub = cng_sub.where(CngTransaction.refuel_date >= start_date)
            dsl_sub = dsl_sub.where(DieselTransaction.refuel_timestamp >= dsl_start_dt)
        if end_date is not None and dsl_end_dt_excl is not None:
            cng_sub = cng_sub.where(CngTransaction.refuel_date <= end_date)
            dsl_sub = dsl_sub.where(DieselTransaction.refuel_timestamp < dsl_end_dt_excl)
        anom_stmt = anom_stmt.where(
            or_(
                AnomalyDetection.cng_tx_id.in_(cng_sub),
                AnomalyDetection.diesel_tx_id.in_(dsl_sub),
            )
        )

    a_row = (await session.execute(anom_stmt)).one()

    if not is_windowed:
        benford_suspects = int(
            (
                await session.execute(
                    select(func.count(ForensicBenfordReport.id)).where(
                        ForensicBenfordReport.is_manipulated_suspect.is_(True)
                    )
                )
            ).scalar_one()
            or 0
        )
    else:
        c_vol_stmt = select(CngTransaction.volume_m3)
        d_vol_stmt = select(DieselTransaction.station_name, DieselTransaction.volume_liters)
        if start_date is not None and dsl_start_dt is not None:
            c_vol_stmt = c_vol_stmt.where(CngTransaction.refuel_date >= start_date)
            d_vol_stmt = d_vol_stmt.where(DieselTransaction.refuel_timestamp >= dsl_start_dt)
        if end_date is not None and dsl_end_dt_excl is not None:
            c_vol_stmt = c_vol_stmt.where(CngTransaction.refuel_date <= end_date)
            d_vol_stmt = d_vol_stmt.where(DieselTransaction.refuel_timestamp < dsl_end_dt_excl)
        c_vols = [float(x) for x in (await session.execute(c_vol_stmt)).scalars().all()]
        d_pairs = [(str(r[0]), float(r[1])) for r in (await session.execute(d_vol_stmt)).all()]
        dyn_benf = _compute_dynamic_benfords_sync(c_vols, d_pairs)
        benford_suspects = sum(1 for b in dyn_benf if b.is_manipulated_suspect)

    return OverviewKpiResponse(
        total_vehicles=int(v_row.total or 0),
        cng_vehicles=int(v_row.cng or 0),
        diesel_vehicles=int(v_row.diesel or 0),
        cng_transactions=cng_tx_cnt,
        diesel_transactions=diesel_tx_cnt,
        avg_data_quality_score=round(float(v_row.avg_q or 100.0), 1),
        quarantined_total=int(q_row.total or 0),
        quarantined_rejected=int(q_row.rej or 0),
        quarantined_isolated_warnings=int(q_row.warn or 0),
        duplicate_plates_reconciled=dup_plates,
        cng_anomalies_count=int(a_row.cng_a or 0),
        diesel_anomalies_count=int(a_row.diesel_a or 0),
        critical_anomalies_count=int(a_row.crit_a or 0),
        benford_suspect_count=benford_suspects,
        estimated_excess_cng_m3=round(float(a_row.ex_cng or 0.0), 1),
        estimated_excess_diesel_liters=round(float(a_row.ex_diesel or 0.0), 1),
        min_data_date=min_dt.isoformat() if min_dt else None,
        max_data_date=max_dt.isoformat() if max_dt else None,
        active_start_date=start_date.isoformat() if start_date else None,
        active_end_date=end_date.isoformat() if end_date else None,
    )


@router.get("/workbench/{fuel_type}", response_model=AnomalyWorkbenchSummaryResponse)
async def get_anomaly_workbench_summary(
    fuel_type: FuelType,
    session: DbSessionDep,
    vehicle_ids: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
) -> AnomalyWorkbenchSummaryResponse:
    """
    Yakıt Anomali Tespiti Çalışma Alanı (Workbench):
    CNG veya Motorin için Tüm Filo, Çoklu Seçili Otobüs veya Tek Otobüs kapsamında
    ve seçili zaman aralığında algoritma kırılımlarını ve araç bazlı metrikleri döner.
    """
    selected_ids = _parse_vehicle_ids(vehicle_ids)
    _, max_global_dt = await _get_global_date_bounds(session)
    ref_end_dt = end_date or max_global_dt

    total_fleet = int(
        (
            await session.execute(
                select(func.count(Vehicle.id)).where(Vehicle.fuel_type == fuel_type.value)
            )
        ).scalar_one()
        or 0
    )

    v_stmt = select(Vehicle).where(Vehicle.fuel_type == fuel_type.value)
    if selected_ids:
        v_stmt = v_stmt.where(Vehicle.id.in_(selected_ids))
    vehicles = list(
        (await session.execute(v_stmt.order_by(Vehicle.plate_number.asc()))).scalars().all()
    )
    scope_v_ids = [v.id for v in vehicles]

    if not selected_ids:
        scope_mode = "FLEET"
    elif len(scope_v_ids) == 1:
        scope_mode = "SINGLE_VEHICLE"
    else:
        scope_mode = "MULTI_VEHICLE"

    if not scope_v_ids:
        return AnomalyWorkbenchSummaryResponse(
            fuel_type=fuel_type,
            scope_mode=scope_mode,
            selected_vehicle_count=0,
            total_fleet_count=total_fleet,
            total_transactions=0,
            total_fuel_volume=0.0,
            anomaly_count=0,
            inspection_recommended_vehicle_count=0,
            watchlist_vehicle_count=0,
            multi_model_consensus_count=0,
            total_excess_fuel=0.0,
            detector_counts={},
            vehicle_rankings=[],
        )

    # İşlem sayısı ve ortalama metrikleri araç bazında (ve tarih penceresinde) SQL ile topla
    tx_stats_by_vid: dict[int, tuple[int, float, float]] = {}
    if fuel_type == FuelType.CNG:
        for i in range(0, len(scope_v_ids), 800):
            sub = scope_v_ids[i : i + 800]
            c_q = select(
                CngTransaction.vehicle_id,
                func.count(CngTransaction.id).label("cnt"),
                func.sum(CngTransaction.volume_m3).label("vol"),
                func.avg(CngTransaction.consumption_m3_per_100km).label("metric"),
            ).where(CngTransaction.vehicle_id.in_(sub))
            if start_date is not None:
                c_q = c_q.where(CngTransaction.refuel_date >= start_date)
            if end_date is not None:
                c_q = c_q.where(CngTransaction.refuel_date <= end_date)
            c_rows = (await session.execute(c_q.group_by(CngTransaction.vehicle_id))).all()
            for r in c_rows:
                tx_stats_by_vid[int(r.vehicle_id)] = (
                    int(r.cnt or 0),
                    float(r.vol or 0.0),
                    round(float(r.metric or 0.0), 2),
                )
    else:
        for i in range(0, len(scope_v_ids), 800):
            sub = scope_v_ids[i : i + 800]
            d_q = select(
                DieselTransaction.vehicle_id,
                func.count(DieselTransaction.id).label("cnt"),
                func.sum(DieselTransaction.volume_liters).label("vol"),
                func.avg(DieselTransaction.delta_hours).label("metric"),
            ).where(DieselTransaction.vehicle_id.in_(sub))
            if start_date is not None:
                d_q = d_q.where(
                    func.date(DieselTransaction.refuel_timestamp) >= start_date.isoformat()
                )
            if end_date is not None:
                d_q = d_q.where(
                    func.date(DieselTransaction.refuel_timestamp) <= end_date.isoformat()
                )
            d_rows = (await session.execute(d_q.group_by(DieselTransaction.vehicle_id))).all()
            for r in d_rows:
                tx_stats_by_vid[int(r.vehicle_id)] = (
                    int(r.cnt or 0),
                    float(r.vol or 0.0),
                    round(float(r.metric or 0.0), 1),
                )

    # Kapsamdaki anomalileri çek ve tarih penceresine + dedektör bazına göre kır
    anom_rows: list[AnomalyDetection] = []
    for i in range(0, len(scope_v_ids), 800):
        sub = scope_v_ids[i : i + 800]
        part = (
            (
                await session.execute(
                    select(AnomalyDetection).where(
                        AnomalyDetection.engine_type == fuel_type.value,
                        AnomalyDetection.vehicle_id.in_(sub),
                    )
                )
            )
            .scalars()
            .all()
        )
        anom_rows.extend(a for a in part if _is_anomaly_in_window(a, start_date, end_date))

    detector_counts: dict[str, int] = (
        {
            "SPC_3SIGMA_BREACH": 0,
            "EWMA_CREEPING_DRIFT": 0,
            "CUSUM_PERSISTENT_SHIFT": 0,
            "ROBUST_MAD_OUTLIER": 0,
            "CHRONIC_PEER_OUTLIER": 0,
            "ISOLATION_FOREST_OUTLIER": 0,
        }
        if fuel_type == FuelType.CNG
        else {
            "TANK_CAPACITY_OVERFILL": 0,
            "POISSON_RAPID_REFUEL": 0,
            "NIGHT_OUT_OF_HOURS_REFUEL": 0,
            "EWMA_FREQUENCY_DRIFT": 0,
            "ISOLATION_FOREST_OUTLIER": 0,
        }
    )

    anom_by_vid: dict[int, list[AnomalyDetection]] = {}
    multi_consensus_cnt = 0
    total_excess = 0.0

    for a in anom_rows:
        anom_by_vid.setdefault(a.vehicle_id, []).append(a)
        total_excess += float(a.estimated_excess_fuel or 0.0)
        if len(a.triggered_rules_json) >= 2:
            multi_consensus_cnt += 1
        for rule in a.triggered_rules_json:
            detector_counts[rule] = detector_counts.get(rule, 0) + 1

    rankings: list[VehicleWorkbenchRankSchema] = []
    total_tx = 0
    total_vol = 0.0
    rec_cnt = 0
    watch_cnt = 0

    status_priority = {"INSPECTION_RECOMMENDED": 2, "WATCHLIST": 1, "NORMAL": 0}

    for v in vehicles:
        cnt, vol, metric = tx_stats_by_vid.get(v.id, (0, 0.0, 0.0))
        total_tx += cnt
        total_vol += vol
        v_anoms = anom_by_vid.get(v.id, [])
        max_risk = max((x.ml_risk_score for x in v_anoms), default=0.0)
        v_excess = sum(x.estimated_excess_fuel for x in v_anoms)
        insp_status, cons_pct, dist_algos, rec_action, insp_reasons = (
            _build_vehicle_inspection_verdict(
                fuel_type,
                metric,
                v_anoms,
                tx_count=cnt,
                reference_end_date=ref_end_dt,
            )
        )
        if insp_status == "INSPECTION_RECOMMENDED":
            rec_cnt += 1
        elif insp_status == "WATCHLIST":
            watch_cnt += 1

        rankings.append(
            VehicleWorkbenchRankSchema(
                vehicle_id=v.id,
                plate_number=v.plate_number,
                garage_name=v.current_garage,
                manufacture_year=v.manufacture_year,
                tx_count=cnt,
                primary_metric_value=metric,
                anomaly_count=len(v_anoms),
                max_risk_score=round(max_risk, 4),
                excess_fuel=round(v_excess, 1),
                inspection_status=insp_status,
                consensus_score_pct=cons_pct,
                distinct_algorithms=dist_algos,
                recommended_action_tr=rec_action,
                inspection_reasons_tr=insp_reasons,
            )
        )

    rankings.sort(
        key=lambda r: (
            status_priority.get(r.inspection_status, 0),
            r.consensus_score_pct,
            r.anomaly_count,
            r.primary_metric_value,
        ),
        reverse=True,
    )

    return AnomalyWorkbenchSummaryResponse(
        fuel_type=fuel_type,
        scope_mode=scope_mode,
        selected_vehicle_count=len(scope_v_ids),
        total_fleet_count=total_fleet,
        total_transactions=total_tx,
        total_fuel_volume=round(total_vol, 1),
        anomaly_count=len(anom_rows),
        inspection_recommended_vehicle_count=rec_cnt,
        watchlist_vehicle_count=watch_cnt,
        multi_model_consensus_count=multi_consensus_cnt,
        total_excess_fuel=round(total_excess, 1),
        detector_counts=detector_counts,
        vehicle_rankings=rankings[:200],
    )


def _dto_to_smart_report_schema(rep: Any, dry_run: bool) -> SmartImportReportSchema:
    return SmartImportReportSchema(
        file_name=rep.file_name,
        source_type=rep.source_type,
        dry_run=dry_run,
        total_rows_in_file=rep.total_rows_in_file,
        in_file_duplicates_collapsed=rep.in_file_duplicates_collapsed,
        inserted_count=rep.inserted_count,
        updated_count=rep.updated_count,
        unchanged_skipped_count=rep.unchanged_skipped_count,
        quarantined_count=rep.quarantined_count,
        duration_ms=rep.duration_ms,
        samples=[
            DiffSampleSchema(action=s.action, key_label=s.key_label, summary_tr=s.summary_tr)
            for s in rep.samples
        ],
        sheets_detected=[
            SheetDetectionSchema(
                sheet_name=sh.sheet_name,
                detected_kind=sh.detected_kind,
                detected_label_tr=sh.detected_label_tr,
                row_count=sh.row_count,
                header_row_index=sh.header_row_index,
                processed=sh.processed,
            )
            for sh in getattr(rep, "sheets_detected", [])
        ],
        column_mappings=[
            ColumnMappingSchema(
                raw_header=cm.raw_header,
                normalized_key=cm.normalized_key,
                canonical_field=cm.canonical_field,
                canonical_label_tr=cm.canonical_label_tr,
                match_type=cm.match_type,
                confidence=cm.confidence,
            )
            for cm in getattr(rep, "column_mappings", [])
        ],
        new_extra_columns=list(getattr(rep, "new_extra_columns", [])),
        inactive_empty_count=int(getattr(rep, "inactive_empty_count", 0)),
        missing_odometer_preserved_count=int(getattr(rep, "missing_odometer_preserved_count", 0)),
        rejected_quarantine_count=int(getattr(rep, "rejected_quarantine_count", 0)),
        isolated_warning_count=int(getattr(rep, "isolated_warning_count", 0)),
        row_accounting_balanced=bool(getattr(rep, "row_accounting_balanced", True)),
        quarantine_breakdown=dict(getattr(rep, "quarantine_breakdown", {})),
    )


def _get_anonim_veriler_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent / "anonim_veriler"
    parents = Path(__file__).resolve().parents
    base = parents[4] if len(parents) > 4 else Path.cwd()
    return base / "anonim_veriler"


@router.get("/ingestion/workspace-files", response_model=list[WorkspaceExcelFileSchema])
async def list_workspace_excel_files() -> list[WorkspaceExcelFileSchema]:
    """Çalışma klasöründeki ('anonim_veriler/') Excel/CSV dosyalarını ve içerdikleri sayfaları listeler."""
    folder = _get_anonim_veriler_dir()
    if not folder.exists() or not folder.is_dir():
        return []
    items: list[WorkspaceExcelFileSchema] = []
    for fp in sorted(folder.iterdir()):
        if not fp.is_file() or fp.suffix.lower() not in {".xlsx", ".xls", ".csv"}:
            continue
        sheets: list[str] = []
        try:
            if fp.suffix.lower() in {".xlsx", ".xls"}:
                xl = pd.ExcelFile(io.BytesIO(fp.read_bytes()), engine="openpyxl")
                sheets = list(xl.sheet_names)
            else:
                sheets = ["CSV"]
        except Exception:
            sheets = []
        items.append(
            WorkspaceExcelFileSchema(
                file_name=fp.name,
                size_kb=round(fp.stat().st_size / 1024.0, 1),
                sheet_names=sheets,
            )
        )
    return items


@router.post("/ingestion/sync-workspace-file", response_model=SmartImportReportSchema)
async def sync_workspace_excel_file(
    session: DbSessionDep,
    file_name: Annotated[str, Query()],
    reset_before: Annotated[bool, Query()] = False,
) -> SmartImportReportSchema:
    """'anonim_veriler/' klasöründeki seçili dosyayı veya 'ALL' ile tüm dosyaları akıllı modda içeri aktarır."""
    folder = _get_anonim_veriler_dir()
    if not folder.exists():
        raise EntityNotFoundError("Çalışma alanında 'anonim_veriler' klasörü bulunamadı.")

    if reset_before:
        await session.execute(delete(AnomalyDetection))
        await session.execute(delete(ForensicBenfordReport))
        await session.execute(delete(QuarantineRecord))
        await session.execute(delete(VehicleReconciliationLog))
        await session.execute(delete(VehicleDriverSummary))
        await session.execute(delete(VehicleRouteSummary))
        await session.execute(delete(VehicleOperationalProfile))
        await session.execute(delete(CngTransaction))
        await session.execute(delete(DieselTransaction))
        await session.execute(delete(Vehicle))
        await session.execute(delete(IngestionBatch))
        await session.commit()

    sync_svc = SmartExcelSyncService(session)

    if file_name == "ALL":
        # Önce YAKIT ve 20 OTOBÜS, ardından SEFER ve OTOBÜS 2. VERİLER sıralamasıyla tümünü birleştir
        files = [
            fp
            for fp in sorted(folder.iterdir())
            if fp.is_file() and fp.suffix.lower() in {".xlsx", ".xls", ".csv"}
        ]
        files.sort(
            key=lambda p: (
                0 if "YAKIT" in p.name.upper() else 1 if "SEFER" in p.name.upper() else 2,
                p.name,
            )
        )

        tot_rows = 0
        tot_dups = 0
        tot_ins = 0
        tot_upd = 0
        tot_unch = 0
        tot_quar = 0
        tot_inactive = 0
        tot_missing_odo = 0
        tot_rejected = 0
        tot_isolated = 0
        all_balanced = True
        merged_q: dict[str, int] = {}
        t0 = time.perf_counter()
        all_samples: list[DiffSampleSchema] = []
        all_sheets: list[SheetDetectionSchema] = []
        all_cols: list[ColumnMappingSchema] = []
        seen_hdr: set[str] = set()
        extra_cols: list[str] = []

        for fp in files:
            rep = await sync_svc.process_file(
                file_name=fp.name,
                content=fp.read_bytes(),
                source_type=SourceFileType.AUTO_WORKBOOK,
                dry_run=False,
            )
            sch = _dto_to_smart_report_schema(rep, dry_run=False)
            tot_rows += sch.total_rows_in_file
            tot_dups += sch.in_file_duplicates_collapsed
            tot_ins += sch.inserted_count
            tot_upd += sch.updated_count
            tot_unch += sch.unchanged_skipped_count
            tot_quar += sch.quarantined_count
            tot_inactive += sch.inactive_empty_count
            tot_missing_odo += sch.missing_odometer_preserved_count
            tot_rejected += sch.rejected_quarantine_count
            tot_isolated += sch.isolated_warning_count
            if not sch.row_accounting_balanced:
                all_balanced = False
            for k_q, v_q in sch.quarantine_breakdown.items():
                merged_q[k_q] = merged_q.get(k_q, 0) + v_q
            for s in sch.samples:
                if len(all_samples) < 12:
                    all_samples.append(s)
            for sh in sch.sheets_detected:
                all_sheets.append(
                    SheetDetectionSchema(
                        sheet_name=f"{fp.name} → {sh.sheet_name}",
                        detected_kind=sh.detected_kind,
                        detected_label_tr=sh.detected_label_tr,
                        row_count=sh.row_count,
                        header_row_index=sh.header_row_index,
                        processed=sh.processed,
                    )
                )
            for cm in sch.column_mappings:
                if cm.raw_header not in seen_hdr:
                    seen_hdr.add(cm.raw_header)
                    all_cols.append(cm)
            for ex in sch.new_extra_columns:
                if ex not in extra_cols:
                    extra_cols.append(ex)

        orch = AnalyticsOrchestratorService(session)
        await orch.run_full_phase1_analysis()
        await checkpoint_sqlite_wal(mode="PASSIVE")
        return SmartImportReportSchema(
            file_name=f"Tüm Klasör ({len(files)} Excel Dosyası)",
            source_type=SourceFileType.AUTO_WORKBOOK,
            dry_run=False,
            total_rows_in_file=tot_rows,
            in_file_duplicates_collapsed=tot_dups,
            inserted_count=tot_ins,
            updated_count=tot_upd,
            unchanged_skipped_count=tot_unch,
            quarantined_count=tot_quar,
            duration_ms=round((time.perf_counter() - t0) * 1000.0, 2),
            samples=all_samples,
            sheets_detected=all_sheets,
            column_mappings=all_cols,
            new_extra_columns=extra_cols,
            inactive_empty_count=tot_inactive,
            missing_odometer_preserved_count=tot_missing_odo,
            rejected_quarantine_count=tot_rejected,
            isolated_warning_count=tot_isolated,
            row_accounting_balanced=all_balanced,
            quarantine_breakdown=merged_q,
        )

    safe_path = (folder / Path(file_name).name).resolve()
    if safe_path.parent != folder.resolve() or not safe_path.is_file():
        raise IngestionFileError(f"Dosya bulunamadı: {file_name}", code="FILE_NOT_FOUND")

    rep = await sync_svc.process_file(
        file_name=safe_path.name,
        content=safe_path.read_bytes(),
        source_type=SourceFileType.AUTO_WORKBOOK,
        dry_run=False,
    )
    if (rep.inserted_count + rep.updated_count) > 0:
        orch = AnalyticsOrchestratorService(session)
        await orch.run_full_phase1_analysis()
    await checkpoint_sqlite_wal(mode="PASSIVE")
    return _dto_to_smart_report_schema(rep, dry_run=False)


@router.post("/ingestion/smart-preview", response_model=SmartImportReportSchema)
async def preview_smart_excel_import(
    session: DbSessionDep,
    file: Annotated[UploadFile, File()],
    source_type: Annotated[SourceFileType, Form()] = SourceFileType.AUTO_WORKBOOK,
    sheet_name: Annotated[str | None, Form()] = None,
) -> SmartImportReportSchema:
    """Dosyayı veritabanına yazmadan önce sayfaları, eşleşen/yeni başlıkları ve satır farklarını önizler."""
    content = await file.read()
    sync_svc = SmartExcelSyncService(session)
    rep = await sync_svc.process_file(
        file_name=file.filename or "import.xlsx",
        content=content,
        source_type=source_type,
        dry_run=True,
        sheet_name=sheet_name or None,
    )
    return _dto_to_smart_report_schema(rep, dry_run=True)


@router.post("/ingestion/smart-sync", response_model=SmartImportReportSchema)
async def execute_smart_excel_sync(
    session: DbSessionDep,
    file: Annotated[UploadFile, File()],
    source_type: Annotated[SourceFileType, Form()] = SourceFileType.AUTO_WORKBOOK,
    sheet_name: Annotated[str | None, Form()] = None,
    auto_analyze: Annotated[bool, Form()] = True,
) -> SmartImportReportSchema:
    """Mükerrerleri atlayarak, değişenleri güncelleyerek ve yenileri ekleyerek akıllı aktarım yapar."""
    content = await file.read()
    sync_svc = SmartExcelSyncService(session)
    rep = await sync_svc.process_file(
        file_name=file.filename or "import.xlsx",
        content=content,
        source_type=source_type,
        dry_run=False,
        sheet_name=sheet_name or None,
    )
    if auto_analyze and (rep.inserted_count + rep.updated_count) > 0:
        orch = AnalyticsOrchestratorService(session)
        await orch.run_full_phase1_analysis()
    await checkpoint_sqlite_wal(mode="PASSIVE")

    return _dto_to_smart_report_schema(rep, dry_run=False)


@router.post("/ingestion/upload", response_model=IngestionResponseSchema)
async def upload_dataset_file(
    session: DbSessionDep,
    source_type: Annotated[SourceFileType, Form()],
    file: Annotated[UploadFile, File()],
    auto_analyze: Annotated[bool, Form()] = True,
) -> IngestionResponseSchema:
    content = await file.read()
    svc = IngestionPipelineService(session)
    res = await svc.ingest_bytes(
        file_name=file.filename or "upload.csv",
        content=content,
        source_type=source_type,
    )
    if auto_analyze and res.valid_rows > 0:
        orch = AnalyticsOrchestratorService(session)
        await orch.run_full_phase1_analysis()

    return IngestionResponseSchema(
        batch_id=res.batch_id,
        file_name=res.file_name,
        source_type=res.source_type,
        status=res.status.value,
        total_rows=res.total_rows,
        valid_rows=res.valid_rows,
        quarantined_rows=res.quarantined_rows,
        duplicate_rows_skipped=res.duplicate_rows_skipped,
        duration_ms=res.duration_ms,
    )


@router.post("/ingestion/seed-demo", response_model=SeedDatasetResponse)
async def seed_scalable_dataset(
    payload: SeedDatasetRequest,
    session: DbSessionDep,
) -> SeedDatasetResponse:
    t0 = time.perf_counter()
    if payload.reset_existing:
        await session.execute(delete(AnomalyDetection))
        await session.execute(delete(ForensicBenfordReport))
        await session.execute(delete(QuarantineRecord))
        await session.execute(delete(VehicleReconciliationLog))
        await session.execute(delete(VehicleDriverSummary))
        await session.execute(delete(VehicleRouteSummary))
        await session.execute(delete(VehicleOperationalProfile))
        await session.execute(delete(CngTransaction))
        await session.execute(delete(DieselTransaction))
        await session.execute(delete(Vehicle))
        await session.execute(delete(IngestionBatch))
        await session.commit()

    bundle = generate_synthetic_fleet_bundle(
        bus_count=payload.bus_count,
        records_per_bus=payload.records_per_bus,
        include_anomalies=True,
        include_corrupted_rows=True,
    )
    svc = IngestionPipelineService(session)
    tag = f"seed_{payload.bus_count}_{int(time.time() * 1000)}"
    r_sum = await svc.ingest_records(
        f"{tag}_karne.csv", bundle.fleet_summary_rows, SourceFileType.FLEET_SUMMARY
    )
    r_cng = await svc.ingest_records(
        f"{tag}_cng.csv", bundle.cng_rows, SourceFileType.CNG_TRANSACTIONS
    )
    r_dsl = await svc.ingest_records(
        f"{tag}_diesel.csv", bundle.diesel_rows, SourceFileType.DIESEL_TRANSACTIONS
    )

    cng_anom = 0
    dsl_anom = 0
    if payload.run_analysis:
        orch = AnalyticsOrchestratorService(session)
        summary = await orch.run_full_phase1_analysis()
        cng_anom = summary.cng_anomalies_found
        dsl_anom = summary.diesel_anomalies_found

    elapsed = round((time.perf_counter() - t0) * 1000.0, 2)
    return SeedDatasetResponse(
        description=bundle.description,
        total_vehicles=r_sum.valid_rows,
        cng_valid_rows=r_cng.valid_rows,
        diesel_valid_rows=r_dsl.valid_rows,
        quarantined_rows=r_sum.quarantined_rows + r_cng.quarantined_rows + r_dsl.quarantined_rows,
        cng_anomalies_found=cng_anom,
        diesel_anomalies_found=dsl_anom,
        total_duration_ms=elapsed,
    )


@router.post("/analytics/run", response_model=AnalysisSummarySchema)
async def trigger_analytics_run(session: DbSessionDep) -> AnalysisSummarySchema:
    orch = AnalyticsOrchestratorService(session)
    res = await orch.run_full_phase1_analysis()
    return AnalysisSummarySchema(
        analysis_run_id=res.analysis_run_id,
        cng_transactions_analyzed=res.cng_transactions_analyzed,
        diesel_transactions_analyzed=res.diesel_transactions_analyzed,
        cng_anomalies_found=res.cng_anomalies_found,
        diesel_anomalies_found=res.diesel_anomalies_found,
        benford_reports_generated=res.benford_reports_generated,
        benford_suspect_scopes=res.benford_suspect_scopes,
        duration_ms=res.duration_ms,
    )


@router.get("/ingestion/batches", response_model=list[IngestionBatchHistorySchema])
async def list_ingestion_batches(
    session: DbSessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> list[IngestionBatchHistorySchema]:
    """Son dosya aktarımlarını ve satır özetlerini tarih sırasıyla döner."""
    rows = (
        (
            await session.execute(
                select(IngestionBatch).order_by(IngestionBatch.ingested_at.desc()).limit(limit)
            )
        )
        .scalars()
        .all()
    )
    return [
        IngestionBatchHistorySchema(
            id=b.id,
            file_name=b.file_name,
            source_type=b.source_type,
            status=b.status,
            total_rows=b.total_rows,
            valid_rows=b.valid_rows,
            quarantined_rows=b.quarantined_rows,
            duplicate_rows_skipped=b.duplicate_rows_skipped,
            duration_ms=b.duration_ms,
            ingested_at=b.ingested_at,
        )
        for b in rows
    ]


@router.get("/system/storage-info", response_model=StorageInfoSchema)
async def get_storage_info(session: DbSessionDep) -> StorageInfoSchema:
    """Yerel veritabanı kalıcılığı, boyutu ve kayıt özeti bilgisini döner."""
    settings = get_settings()
    db_url = settings.database_url
    is_sqlite = db_url.startswith("sqlite")
    db_file_name = "fuel_analytics.db"
    db_size_kb = 0.0

    if is_sqlite:
        raw_path = db_url.split("///", 1)[-1].split("?", 1)[0]
        if raw_path and raw_path != ":memory:":
            p = Path(raw_path)
            db_file_name = p.name
            try:
                if p.exists():
                    wal_p = Path(f"{p}-wal")
                    total_bytes = p.stat().st_size + (wal_p.stat().st_size if wal_p.exists() else 0)
                    db_size_kb = round(total_bytes / 1024.0, 1)
            except OSError:
                db_size_kb = 0.0
        else:
            db_file_name = ":memory:"

    total_batches = int(
        (await session.execute(select(func.count(IngestionBatch.id)))).scalar_one() or 0
    )
    total_vehicles = int((await session.execute(select(func.count(Vehicle.id)))).scalar_one() or 0)

    return StorageInfoSchema(
        storage_mode="SQLite (Yerel)" if is_sqlite else "PostgreSQL",
        db_file_name=db_file_name,
        db_size_kb=db_size_kb,
        wal_enabled=is_sqlite,
        total_batches=total_batches,
        total_vehicles=total_vehicles,
        persistent_location_tr="Kullanıcı Uygulama Verisi (Otomatik Korunan Yerel Depolama)",
    )


@router.post("/system/checkpoint")
async def trigger_wal_checkpoint() -> dict[str, Any]:
    """WAL günlüğündeki yazımları ana SQLite dosyasına güvenli biçimde işler."""
    ok = await checkpoint_sqlite_wal(mode="TRUNCATE")
    return {"status": "ok", "checkpointed": ok}


@router.get("/vehicles", response_model=PaginatedResponse[VehicleSchema])
async def list_vehicles(
    session: DbSessionDep,
    fuel_type: FuelType | None = None,
    search: str | None = None,
    limit: Annotated[int, Query(ge=1, le=2000)] = 200,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[VehicleSchema]:
    base = select(Vehicle)
    count_stmt = select(func.count(Vehicle.id))

    if fuel_type is not None:
        base = base.where(Vehicle.fuel_type == fuel_type.value)
        count_stmt = count_stmt.where(Vehicle.fuel_type == fuel_type.value)
    if search:
        pattern = f"%{search.strip().upper()}%"
        base = base.where(
            Vehicle.plate_number.ilike(pattern) | Vehicle.current_garage.ilike(pattern)
        )
        count_stmt = count_stmt.where(
            Vehicle.plate_number.ilike(pattern) | Vehicle.current_garage.ilike(pattern)
        )

    total = int((await session.execute(count_stmt)).scalar_one() or 0)
    rows = (
        (
            await session.execute(
                base.order_by(Vehicle.plate_number.asc()).limit(limit).offset(offset)
            )
        )
        .scalars()
        .all()
    )

    items = [
        VehicleSchema(
            id=v.id,
            plate_number=v.plate_number,
            brand=v.brand,
            model=v.model,
            fuel_type=FuelType(v.fuel_type),
            body_type=v.body_type,
            manufacture_year=v.manufacture_year,
            current_garage=v.current_garage,
            passenger_capacity=v.passenger_capacity,
            data_quality_score=v.data_quality_score,
            quality_metrics=v.quality_metrics_json,
        )
        for v in rows
    ]
    return PaginatedResponse(
        items=items, total=total, limit=limit, offset=offset, has_more=(offset + len(items)) < total
    )


@router.get("/quarantine", response_model=PaginatedResponse[QuarantineItemSchema])
async def list_quarantine_records(
    session: DbSessionDep,
    severity: QuarantineSeverity | None = None,
    search: str | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[QuarantineItemSchema]:
    base = select(QuarantineRecord)
    cnt = select(func.count(QuarantineRecord.id))

    if severity is not None:
        base = base.where(QuarantineRecord.severity == severity.value)
        cnt = cnt.where(QuarantineRecord.severity == severity.value)
    if search:
        pat = f"%{search.strip()}%"
        base = base.where(
            QuarantineRecord.plate_hint.ilike(pat) | QuarantineRecord.error_code.ilike(pat)
        )
        cnt = cnt.where(
            QuarantineRecord.plate_hint.ilike(pat) | QuarantineRecord.error_code.ilike(pat)
        )

    total = int((await session.execute(cnt)).scalar_one() or 0)
    rows = (
        (
            await session.execute(
                base.order_by(QuarantineRecord.id.desc()).limit(limit).offset(offset)
            )
        )
        .scalars()
        .all()
    )

    items = [
        QuarantineItemSchema(
            id=r.id,
            batch_id=r.batch_id,
            source_type=r.source_type,
            row_index=r.row_index,
            plate_hint=r.plate_hint,
            error_code=r.error_code,
            severity=r.severity,
            error_message_tr=r.error_message_tr,
            raw_row=r.raw_row_json,
            created_at=r.created_at,
        )
        for r in rows
    ]
    return PaginatedResponse(
        items=items, total=total, limit=limit, offset=offset, has_more=(offset + len(items)) < total
    )


@router.get("/reconciliation", response_model=PaginatedResponse[ReconciliationItemSchema])
async def list_reconciliation_logs(
    session: DbSessionDep,
    only_duplicates: bool = False,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[ReconciliationItemSchema]:
    base = select(VehicleReconciliationLog)
    cnt = select(func.count(VehicleReconciliationLog.id))
    if only_duplicates:
        base = base.where(VehicleReconciliationLog.is_duplicate_plate.is_(True))
        cnt = cnt.where(VehicleReconciliationLog.is_duplicate_plate.is_(True))

    total = int((await session.execute(cnt)).scalar_one() or 0)
    rows = (
        (
            await session.execute(
                base.order_by(
                    VehicleReconciliationLog.is_duplicate_plate.desc(),
                    VehicleReconciliationLog.plate_number.asc(),
                )
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )

    items = [
        ReconciliationItemSchema(
            id=r.id,
            plate_number=r.plate_number,
            garage_name=r.garage_name,
            period_label=r.period_label,
            active_hours=r.active_hours,
            reported_avg_km=r.reported_avg_km,
            avg_passengers=r.avg_passengers,
            is_duplicate_plate=r.is_duplicate_plate,
            resolution_action=r.resolution_action,
            resolution_note_tr=r.resolution_note_tr,
        )
        for r in rows
    ]
    return PaginatedResponse(
        items=items, total=total, limit=limit, offset=offset, has_more=(offset + len(items)) < total
    )


@router.get("/anomalies/{fuel_type}", response_model=PaginatedResponse[AnomalyItemSchema])
async def list_engine_anomalies(
    fuel_type: FuelType,
    session: DbSessionDep,
    vehicle_ids: str | None = None,
    rule: str | None = None,
    min_consensus: Annotated[int, Query(ge=1, le=5)] = 1,
    severity: AnomalySeverity | None = None,
    search: str | None = None,
    min_risk: Annotated[float, Query(ge=0.0, le=1.0)] = 0.0,
    start_date: date | None = None,
    end_date: date | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 150,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[AnomalyItemSchema]:
    """
    CNG veya Motorin anomalilerini; Tüm Filo, Çoklu Seçili Araçlar veya Tek Araç,
    seçilen zaman aralığı ve algoritma / uzlaşı sayısına göre filtreleyerek döner.
    """
    selected_ids = _parse_vehicle_ids(vehicle_ids)
    base = select(AnomalyDetection).where(
        AnomalyDetection.engine_type == fuel_type.value,
        AnomalyDetection.ml_risk_score >= min_risk,
    )

    if selected_ids:
        base = base.where(AnomalyDetection.vehicle_id.in_(selected_ids))
    if severity is not None:
        base = base.where(AnomalyDetection.severity == severity.value)
    if search:
        pat = f"%{search.strip()}%"
        base = base.where(
            AnomalyDetection.plate_number.ilike(pat) | AnomalyDetection.explanation_tr.ilike(pat)
        )

    rows_all = (
        (
            await session.execute(
                base.order_by(AnomalyDetection.ml_risk_score.desc(), AnomalyDetection.id.desc())
            )
        )
        .scalars()
        .all()
    )

    filtered = [
        r
        for r in rows_all
        if len(r.triggered_rules_json) >= min_consensus
        and (rule is None or rule in r.triggered_rules_json)
        and _is_anomaly_in_window(r, start_date, end_date)
    ]

    total = len(filtered)
    sliced = filtered[offset : offset + limit]

    items = [
        AnomalyItemSchema(
            id=r.id,
            engine_type=FuelType(r.engine_type),
            vehicle_id=r.vehicle_id,
            plate_number=r.plate_number,
            triggered_rules=r.triggered_rules_json,
            consensus_count=len(r.triggered_rules_json),
            statistical_metric=r.statistical_metric,
            ml_risk_score=r.ml_risk_score,
            severity=r.severity,
            shap_values=[ShapItemSchema(**s) for s in r.shap_values_json],
            explanation_tr=r.explanation_tr,
            estimated_excess_fuel=r.estimated_excess_fuel,
            context=r.context_json,
            detected_at=r.detected_at,
        )
        for r in sliced
    ]
    return PaginatedResponse(
        items=items, total=total, limit=limit, offset=offset, has_more=(offset + len(items)) < total
    )


@router.get("/cng/vehicles/{vehicle_id}/spc-series", response_model=VehicleSpcSeriesResponse)
async def get_cng_vehicle_spc_series(
    vehicle_id: int,
    session: DbSessionDep,
    max_points: Annotated[int, Query(ge=20, le=500)] = 150,
    start_date: date | None = None,
    end_date: date | None = None,
) -> VehicleSpcSeriesResponse:
    """Seçilen Karsan (CNG) aracının tam geçmiş bazlı Shewhart 3σ, EWMA ve CUSUM serisini (seçili tarih penceresinde) döner."""
    vehicle = (
        await session.execute(
            select(Vehicle).where(Vehicle.id == vehicle_id, Vehicle.fuel_type == FuelType.CNG.value)
        )
    ).scalar_one_or_none()
    if vehicle is None:
        raise EntityNotFoundError(f"CNG aracı bulunamadı (ID={vehicle_id}).")

    all_txs = list(
        (
            await session.execute(
                select(CngTransaction)
                .where(CngTransaction.vehicle_id == vehicle_id)
                .order_by(CngTransaction.refuel_date.asc(), CngTransaction.id.asc())
            )
        )
        .scalars()
        .all()
    )

    valid_cons = np.array(
        [t.consumption_m3_per_100km for t in all_txs if t.consumption_m3_per_100km is not None],
        dtype=np.float64,
    )
    mean_v, std_v, ucl_v = compute_robust_spc_bounds(valid_cons, sigma_mult=3.0)
    warn_ucl = mean_v + 2.0 * std_v
    capped_cons = winsorize_series_for_memory_filters(
        valid_cons, center=mean_v, sigma=std_v, cap_sigma=3.5
    )
    ewma_vals = compute_ewma_series(capped_cons, alpha=0.30, baseline=mean_v)
    cusum_vals, cusum_h = compute_tabular_cusum_upper(
        capped_cons, target_mean=mean_v, sigma=std_v, slack_k_sigma=0.5
    )

    anom_by_cng_tx: dict[int, AnomalyDetection] = {
        int(a.cng_tx_id): a
        for a in (
            await session.execute(
                select(AnomalyDetection).where(
                    AnomalyDetection.vehicle_id == vehicle_id,
                    AnomalyDetection.cng_tx_id.is_not(None),
                )
            )
        )
        .scalars()
        .all()
        if a.cng_tx_id is not None
    }

    ewma_iter = iter(ewma_vals.tolist())
    cusum_iter = iter(cusum_vals.tolist())
    all_points: list[tuple[date, SpcPointSchema]] = []
    for t in all_txs:
        has_cons = t.consumption_m3_per_100km is not None
        ew = round(next(ewma_iter), 2) if has_cons else None
        cu = round(next(cusum_iter), 2) if has_cons else None
        matched_anom = anom_by_cng_tx.get(t.id)
        callout: str | None = None
        if matched_anom is not None:
            rset = set(matched_anom.triggered_rules_json or [])
            pct_diff = (
                round(((t.consumption_m3_per_100km - mean_v) / max(mean_v, 1.0)) * 100.0)
                if t.consumption_m3_per_100km is not None and mean_v > 0
                else 0
            )
            pct_suffix = f" (+%{pct_diff})" if pct_diff > 0 else ""
            if "CHRONIC_PEER_OUTLIER" in rset:
                callout = f"Model Üstü Kronik Tüketim{pct_suffix}"
            elif "SPC_3SIGMA_BREACH" in rset or "ROBUST_MAD_OUTLIER" in rset:
                callout = f"Sınır Aşımı: Ani Tüketim{pct_suffix}"
            elif "CUSUM_PERSISTENT_SHIFT" in rset:
                callout = f"Biriken Fazla Yakıt{pct_suffix}"
            elif "EWMA_CREEPING_DRIFT" in rset:
                callout = f"Kademeli Artış{pct_suffix}"
            else:
                callout = f"Yol-Yakıt Uyumsuzluğu{pct_suffix}"

        all_points.append(
            (
                t.refuel_date,
                SpcPointSchema(
                    tx_id=t.id,
                    refuel_date=t.refuel_date.isoformat(),
                    odometer_km=t.odometer_km,
                    delta_km=t.delta_km,
                    volume_m3=t.volume_m3,
                    consumption_m3_per_100km=t.consumption_m3_per_100km,
                    ewma_value=ew,
                    cusum_value=cu,
                    odometer_status=t.odometer_status,
                    anomaly_id=matched_anom.id if matched_anom else None,
                    anomaly_severity=matched_anom.severity if matched_anom else None,
                    triggered_rules=list(matched_anom.triggered_rules_json) if matched_anom else [],
                    point_callout_tr=callout,
                    plain_reason_tr=matched_anom.explanation_tr if matched_anom else None,
                ),
            )
        )

    points = [
        pt
        for dt_val, pt in all_points
        if (start_date is None or dt_val >= start_date) and (end_date is None or dt_val <= end_date)
    ]
    if len(points) > max_points:
        points = points[-max_points:]

    return VehicleSpcSeriesResponse(
        vehicle_id=vehicle.id,
        plate_number=vehicle.plate_number,
        garage_name=vehicle.current_garage,
        baseline_mean=round(mean_v, 2),
        spc_warning_ucl=round(warn_ucl, 2),
        spc_ucl=round(ucl_v, 2),
        cusum_ucl=round(cusum_h, 2),
        points=points,
    )


@router.get(
    "/diesel/vehicles/{vehicle_id}/timeline-series",
    response_model=VehicleDieselTimelineResponse,
)
async def get_diesel_vehicle_timeline_series(
    vehicle_id: int,
    session: DbSessionDep,
    max_points: Annotated[int, Query(ge=20, le=500)] = 150,
    start_date: date | None = None,
    end_date: date | None = None,
) -> VehicleDieselTimelineResponse:
    """Seçilen tek bir Mercedes-Benz (Motorin) aracının kronolojik süre (Δt), EWMA hacim ve gece dolum serisini döner."""
    vehicle = (
        await session.execute(
            select(Vehicle).where(
                Vehicle.id == vehicle_id, Vehicle.fuel_type == FuelType.DIESEL.value
            )
        )
    ).scalar_one_or_none()
    if vehicle is None:
        raise EntityNotFoundError(f"Motorin aracı bulunamadı (ID={vehicle_id}).")

    all_txs = list(
        (
            await session.execute(
                select(DieselTransaction)
                .where(DieselTransaction.vehicle_id == vehicle_id)
                .order_by(DieselTransaction.refuel_timestamp.asc(), DieselTransaction.id.asc())
            )
        )
        .scalars()
        .all()
    )

    vols = np.array([t.volume_liters for t in all_txs], dtype=np.float64)
    deltas = np.array(
        [t.delta_hours for t in all_txs if t.delta_hours is not None and t.delta_hours >= 0.50],
        dtype=np.float64,
    )
    med_l = float(np.median(vols)) if vols.size > 0 else 150.0
    med_h = float(np.median(deltas)) if deltas.size > 0 else 22.0
    ewma_l = compute_ewma_series(vols, alpha=0.30, baseline=med_l)

    anom_by_diesel_tx: dict[int, AnomalyDetection] = {
        int(a.diesel_tx_id): a
        for a in (
            await session.execute(
                select(AnomalyDetection).where(
                    AnomalyDetection.vehicle_id == vehicle_id,
                    AnomalyDetection.diesel_tx_id.is_not(None),
                )
            )
        )
        .scalars()
        .all()
        if a.diesel_tx_id is not None
    }

    settings = get_settings()
    n_start = settings.diesel_night_start_hour
    n_end = settings.diesel_night_end_hour

    points: list[DieselTimelinePointSchema] = []
    for idx, t in enumerate(all_txs):
        tx_dt = t.refuel_timestamp.date()
        if start_date is not None and tx_dt < start_date:
            continue
        if end_date is not None and tx_dt > end_date:
            continue
        matched_anom = anom_by_diesel_tx.get(t.id)
        callout: str | None = None
        if matched_anom is not None:
            rset = set(matched_anom.triggered_rules_json or [])
            if "TANK_CAPACITY_OVERFILL" in rset:
                callout = f"Depo Kapasitesi Aşımı ({t.volume_liters:.0f} L)"
            elif "POISSON_RAPID_REFUEL" in rset:
                dh_lbl = f" ({t.delta_hours:.1f} sa)" if t.delta_hours is not None else ""
                callout = f"Kısa Süreli Alım{dh_lbl}"
            elif "STATION_EXCESS_VOLUME" in rset:
                callout = f"Fazla Dolum ({t.volume_liters:.0f} L)"
            elif "NIGHT_OUT_OF_HOURS_REFUEL" in rset:
                callout = f"Gece Alımı ({t.refuel_timestamp.strftime('%H:%M')})"
            elif "EWMA_FREQUENCY_DRIFT" in rset:
                callout = "Sıklaşan Dolum"
            else:
                callout = "Olağan Dışı Dolum"

        points.append(
            DieselTimelinePointSchema(
                tx_id=t.id,
                refuel_timestamp=t.refuel_timestamp.isoformat(),
                short_label=t.refuel_timestamp.strftime("%d.%m %H:%M"),
                station_name=t.station_name,
                volume_liters=round(t.volume_liters, 1),
                delta_hours=round(t.delta_hours, 2) if t.delta_hours is not None else None,
                ewma_liters=round(float(ewma_l[idx]), 1),
                hour_of_day=t.hour_of_day,
                is_night_refuel=(n_start <= t.hour_of_day < n_end),
                anomaly_id=matched_anom.id if matched_anom else None,
                anomaly_severity=matched_anom.severity if matched_anom else None,
                triggered_rules=list(matched_anom.triggered_rules_json) if matched_anom else [],
                point_callout_tr=callout,
                plain_reason_tr=matched_anom.explanation_tr if matched_anom else None,
            )
        )
    if len(points) > max_points:
        points = points[-max_points:]

    return VehicleDieselTimelineResponse(
        vehicle_id=vehicle.id,
        plate_number=vehicle.plate_number,
        garage_name=vehicle.current_garage,
        median_liters=round(med_l, 1),
        median_interval_hours=round(med_h, 1),
        min_safe_interval_hours=settings.diesel_min_full_tank_interval_hours,
        points=points,
    )


@router.get("/forensics/benford", response_model=list[BenfordReportSchema])
async def list_benford_reports(
    session: DbSessionDep,
    fuel_type: FuelType | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
) -> list[BenfordReportSchema]:
    if start_date is not None or end_date is not None:
        c_vols: list[float] = []
        d_pairs: list[tuple[str, float]] = []
        if fuel_type in (None, FuelType.CNG):
            c_stmt = select(CngTransaction.volume_m3)
            if start_date is not None:
                c_stmt = c_stmt.where(CngTransaction.refuel_date >= start_date)
            if end_date is not None:
                c_stmt = c_stmt.where(CngTransaction.refuel_date <= end_date)
            c_vols = [float(x) for x in (await session.execute(c_stmt)).scalars().all()]
        if fuel_type in (None, FuelType.DIESEL):
            d_stmt = select(DieselTransaction.station_name, DieselTransaction.volume_liters)
            if start_date is not None:
                d_stmt = d_stmt.where(
                    func.date(DieselTransaction.refuel_timestamp) >= start_date.isoformat()
                )
            if end_date is not None:
                d_stmt = d_stmt.where(
                    func.date(DieselTransaction.refuel_timestamp) <= end_date.isoformat()
                )
            d_pairs = [(str(r[0]), float(r[1])) for r in (await session.execute(d_stmt)).all()]
        return _compute_dynamic_benfords_sync(c_vols, d_pairs, fuel_filter=fuel_type)

    stmt = select(ForensicBenfordReport).order_by(
        ForensicBenfordReport.is_manipulated_suspect.desc(),
        ForensicBenfordReport.scope_type.asc(),
    )
    if fuel_type is not None:
        stmt = stmt.where(ForensicBenfordReport.fuel_type == fuel_type.value)

    rows = (await session.execute(stmt)).scalars().all()
    return [
        BenfordReportSchema(
            id=r.id,
            fuel_type=r.fuel_type,
            scope_type=r.scope_type,
            scope_name=r.scope_name,
            sample_size=r.sample_size,
            observed_freq=r.observed_freq_json,
            expected_freq=r.expected_freq_json,
            observed_counts=r.observed_counts_json,
            chi2_stat=r.chi2_stat,
            p_value=r.p_value,
            mad_value=r.mad_value,
            conformity_status=r.conformity_status,
            is_manipulated_suspect=r.is_manipulated_suspect,
            report_tr=r.report_tr,
        )
        for r in rows
    ]


@router.get("/diesel/station-heatmap", response_model=list[StationHourCellSchema])
async def get_diesel_station_heatmap(
    session: DbSessionDep,
    start_date: date | None = None,
    end_date: date | None = None,
) -> list[StationHourCellSchema]:
    stmt = select(
        DieselTransaction.station_name,
        DieselTransaction.hour_of_day,
        func.count(DieselTransaction.id).label("cnt"),
        func.sum(DieselTransaction.volume_liters).label("tot_l"),
    )
    if start_date is not None:
        stmt = stmt.where(func.date(DieselTransaction.refuel_timestamp) >= start_date.isoformat())
    if end_date is not None:
        stmt = stmt.where(func.date(DieselTransaction.refuel_timestamp) <= end_date.isoformat())
    stmt = stmt.group_by(DieselTransaction.station_name, DieselTransaction.hour_of_day).order_by(
        DieselTransaction.station_name.asc(), DieselTransaction.hour_of_day.asc()
    )
    rows = (await session.execute(stmt)).all()
    return [
        StationHourCellSchema(
            station_name=str(r.station_name),
            hour_of_day=int(r.hour_of_day),
            tx_count=int(r.cnt or 0),
            total_liters=round(float(r.tot_l or 0.0), 1),
        )
        for r in rows
    ]


TR_MONTH_NAMES = {
    1: "Ocak",
    2: "Şubat",
    3: "Mart",
    4: "Nisan",
    5: "Mayıs",
    6: "Haziran",
    7: "Temmuz",
    8: "Ağustos",
    9: "Eylül",
    10: "Ekim",
    11: "Kasım",
    12: "Aralık",
}


async def _assemble_fleet_command_items(
    session: AsyncSession,
    only_vehicle_id: int | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
) -> tuple[list[FleetCommandVehicleSchema], dict[int, list[str]]]:
    _, max_global_dt = await _get_global_date_bounds(session)
    ref_end_dt = end_date or max_global_dt
    is_windowed = start_date is not None or end_date is not None

    v_stmt = select(Vehicle)
    if only_vehicle_id is not None:
        v_stmt = v_stmt.where(Vehicle.id == only_vehicle_id)
    vehicles = list(
        (await session.execute(v_stmt.order_by(Vehicle.plate_number.asc()))).scalars().all()
    )
    if not vehicles:
        return [], {}

    v_ids = [v.id for v in vehicles]

    # CNG agregasyonu
    cng_stats: dict[int, tuple[int, float, float, float | None, str | None, str]] = {}
    for i in range(0, len(v_ids), 800):
        sub = v_ids[i : i + 800]
        c_q = select(
            CngTransaction.vehicle_id,
            func.count(CngTransaction.id).label("cnt"),
            func.sum(CngTransaction.volume_m3).label("vol"),
            func.avg(CngTransaction.consumption_m3_per_100km).label("metric"),
            func.max(CngTransaction.odometer_km).label("max_km"),
            func.max(CngTransaction.refuel_date).label("last_dt"),
            func.max(CngTransaction.garage_name).label("st"),
        ).where(CngTransaction.vehicle_id.in_(sub))
        if start_date is not None:
            c_q = c_q.where(CngTransaction.refuel_date >= start_date)
        if end_date is not None:
            c_q = c_q.where(CngTransaction.refuel_date <= end_date)
        c_rows = (await session.execute(c_q.group_by(CngTransaction.vehicle_id))).all()
        for r in c_rows:
            cng_stats[int(r.vehicle_id)] = (
                int(r.cnt or 0),
                round(float(r.vol or 0.0), 1),
                round(float(r.metric or 0.0), 2),
                float(r.max_km) if r.max_km is not None else None,
                str(r.last_dt) if r.last_dt is not None else None,
                str(r.st or ""),
            )

    # Motorin agregasyonu
    dsl_stats: dict[int, tuple[int, float, float, float | None, str | None, str]] = {}
    dsl_start_dt, dsl_end_dt_excl = _diesel_ts_bounds(start_date, end_date)
    for i in range(0, len(v_ids), 800):
        sub = v_ids[i : i + 800]
        d_q = select(
            DieselTransaction.vehicle_id,
            func.count(DieselTransaction.id).label("cnt"),
            func.sum(DieselTransaction.volume_liters).label("vol"),
            func.avg(DieselTransaction.delta_hours).label("metric"),
            func.max(DieselTransaction.odometer_km).label("max_km"),
            func.max(DieselTransaction.refuel_timestamp).label("last_ts"),
            func.max(DieselTransaction.station_name).label("st"),
        ).where(DieselTransaction.vehicle_id.in_(sub))
        if dsl_start_dt is not None:
            d_q = d_q.where(DieselTransaction.refuel_timestamp >= dsl_start_dt)
        if dsl_end_dt_excl is not None:
            d_q = d_q.where(DieselTransaction.refuel_timestamp < dsl_end_dt_excl)
        d_rows = (await session.execute(d_q.group_by(DieselTransaction.vehicle_id))).all()
        for r in d_rows:
            last_str = None
            if r.last_ts is not None:
                last_str = str(r.last_ts)[:16].replace("T", " ")
            dsl_stats[int(r.vehicle_id)] = (
                int(r.cnt or 0),
                round(float(r.vol or 0.0), 1),
                round(float(r.metric or 0.0), 1),
                float(r.max_km) if r.max_km is not None else None,
                last_str,
                str(r.st or ""),
            )

    # Anomaliler (tarih penceresine göre filtrelenmiş)
    anom_by_vid: dict[int, list[AnomalyDetection]] = {}
    for i in range(0, len(v_ids), 800):
        sub = v_ids[i : i + 800]
        a_rows = (
            (
                await session.execute(
                    select(AnomalyDetection).where(AnomalyDetection.vehicle_id.in_(sub))
                )
            )
            .scalars()
            .all()
        )
        for a in a_rows:
            if _is_anomaly_in_window(a, start_date, end_date):
                anom_by_vid.setdefault(a.vehicle_id, []).append(a)

    # Operasyonel profiller
    prof_by_vid: dict[int, VehicleOperationalProfile] = {}
    for i in range(0, len(v_ids), 800):
        sub = v_ids[i : i + 800]
        p_rows = (
            (
                await session.execute(
                    select(VehicleOperationalProfile).where(
                        VehicleOperationalProfile.vehicle_id.in_(sub)
                    )
                )
            )
            .scalars()
            .all()
        )
        for p in p_rows:
            prof_by_vid[p.vehicle_id] = p

    curr_year = 2026
    items: list[FleetCommandVehicleSchema] = []
    reasons_map: dict[int, list[str]] = {}

    for v in vehicles:
        f_enum = FuelType(v.fuel_type)
        prof = prof_by_vid.get(v.id)
        if f_enum == FuelType.CNG:
            cnt, vol, metric, max_km, last_lbl, st_name = cng_stats.get(
                v.id, (0, 0.0, 0.0, None, None, "")
            )
            unit = "m³"
        else:
            cnt, vol, metric, max_km, last_lbl, st_name = dsl_stats.get(
                v.id, (0, 0.0, 0.0, None, None, "")
            )
            unit = "L"

        if not is_windowed and vol == 0.0 and prof is not None and prof.nine_month_fuel_volume:
            vol = round(float(prof.nine_month_fuel_volume), 1)

        latest_km = max_km
        if latest_km is None and prof is not None and prof.latest_odometer_km:
            latest_km = prof.latest_odometer_km

        stations_str = (
            prof.stations_visited if prof and prof.stations_visited else st_name
        ) or v.current_garage
        v_anoms = anom_by_vid.get(v.id, [])
        crit_cnt = sum(1 for x in v_anoms if x.severity == AnomalySeverity.CRITICAL.value)
        excess_f = round(sum(float(x.estimated_excess_fuel or 0.0) for x in v_anoms), 1)

        insp_status, cons_pct, dist_algos, rec_action, insp_reasons = (
            _build_vehicle_inspection_verdict(
                f_enum,
                metric,
                v_anoms,
                tx_count=cnt,
                reference_end_date=ref_end_dt,
            )
        )
        reasons_map[v.id] = insp_reasons

        est_km_9m = float(prof.est_km_9m) if prof else 0.0
        fuel_base_9m = (
            float(prof.nine_month_fuel_volume) if (prof and prof.nine_month_fuel_volume) else vol
        )
        op_per_100km: float | None = None
        if is_windowed and f_enum == FuelType.CNG and metric > 0:
            op_per_100km = metric
        elif est_km_9m > 100.0 and fuel_base_9m > 0.0:
            op_per_100km = round((fuel_base_9m / est_km_9m) * 100.0, 2)
        elif f_enum == FuelType.CNG and metric > 0:
            op_per_100km = metric

        age = (curr_year - v.manufacture_year) if v.manufacture_year else None

        items.append(
            FleetCommandVehicleSchema(
                vehicle_id=v.id,
                plate_number=v.plate_number,
                brand=v.brand,
                model=v.model,
                fuel_type=f_enum,
                body_type=v.body_type,
                manufacture_year=v.manufacture_year,
                vehicle_age=age,
                current_garage=v.current_garage,
                passenger_capacity=v.passenger_capacity,
                data_quality_score=round(v.data_quality_score, 1),
                tx_count=cnt,
                total_fuel_volume=vol,
                fuel_unit=unit,
                avg_primary_metric=metric,
                latest_odometer_km=latest_km,
                last_refuel_label=last_lbl,
                stations_visited=stations_str,
                anomaly_count=len(v_anoms),
                critical_count=crit_cnt,
                excess_fuel=excess_f,
                consensus_score_pct=cons_pct,
                inspection_status=insp_status,
                distinct_algorithms=dist_algos,
                recommended_action_tr=rec_action,
                distinct_routes_count=prof.distinct_routes_count if prof else 0,
                distinct_drivers_count=prof.distinct_drivers_count if prof else 0,
                trips_12d=prof.trips_12d if prof else 0,
                est_km_9m=round(est_km_9m, 1),
                est_passengers_9m=prof.est_passengers_9m if prof else 0,
                route_codes_csv=prof.route_codes_csv if prof else "",
                fuel_per_100km_operational=op_per_100km,
            )
        )

    return items, reasons_map


@router.get("/fleet/command-center", response_model=FleetCommandCenterResponse)
async def get_fleet_command_center(
    session: DbSessionDep,
    start_date: date | None = None,
    end_date: date | None = None,
) -> FleetCommandCenterResponse:
    """Tüm otobüsleri (CNG + Motorin), seçili zaman aralığındaki yakıt ve anomali sağlıklarıyla döner."""
    items, _ = await _assemble_fleet_command_items(
        session, start_date=start_date, end_date=end_date
    )

    status_rank = {"INSPECTION_RECOMMENDED": 2, "WATCHLIST": 1, "NORMAL": 0}
    items.sort(
        key=lambda x: (
            status_rank.get(x.inspection_status, 0),
            x.consensus_score_pct,
            x.total_fuel_volume,
        ),
        reverse=True,
    )

    cng_cnt = sum(1 for x in items if x.fuel_type == FuelType.CNG)
    dsl_cnt = sum(1 for x in items if x.fuel_type == FuelType.DIESEL)
    rec_cnt = sum(1 for x in items if x.inspection_status == "INSPECTION_RECOMMENDED")
    watch_cnt = sum(1 for x in items if x.inspection_status == "WATCHLIST")
    norm_cnt = sum(1 for x in items if x.inspection_status == "NORMAL")
    tot_cng_v = round(sum(x.total_fuel_volume for x in items if x.fuel_type == FuelType.CNG), 1)
    tot_dsl_v = round(sum(x.total_fuel_volume for x in items if x.fuel_type == FuelType.DIESEL), 1)
    tot_pass = sum(x.est_passengers_9m for x in items)
    tot_km = round(sum(x.est_km_9m for x in items), 1)
    garages = sorted({x.current_garage for x in items if x.current_garage})

    return FleetCommandCenterResponse(
        total_vehicles=len(items),
        cng_vehicles=cng_cnt,
        diesel_vehicles=dsl_cnt,
        inspection_recommended_count=rec_cnt,
        watchlist_count=watch_cnt,
        normal_count=norm_cnt,
        total_cng_volume_m3=tot_cng_v,
        total_diesel_volume_liters=tot_dsl_v,
        total_est_passengers_9m=tot_pass,
        total_est_km_9m=tot_km,
        garages=garages,
        items=items,
    )


@router.get("/fleet/vehicles/{vehicle_id}/dossier", response_model=Vehicle360DossierResponse)
async def get_vehicle_360_dossier(
    vehicle_id: int,
    session: DbSessionDep,
    start_date: date | None = None,
    end_date: date | None = None,
) -> Vehicle360DossierResponse:
    """Seçilen otobüsün 360° dijital karnesini (aylık yakıt, hatlar, şoförler, son ikmaller ve algoritmalar) döner."""
    items, reasons_map = await _assemble_fleet_command_items(
        session, only_vehicle_id=vehicle_id, start_date=start_date, end_date=end_date
    )
    if not items:
        raise EntityNotFoundError(f"Otobüs bulunamadı (ID={vehicle_id}).")
    v_item = items[0]
    is_windowed = start_date is not None or end_date is not None

    prof = (
        await session.execute(
            select(VehicleOperationalProfile).where(
                VehicleOperationalProfile.vehicle_id == vehicle_id
            )
        )
    ).scalar_one_or_none()

    monthly_points: list[MonthlyFuelPointSchema] = []
    if not is_windowed and prof and prof.monthly_fuel_json:
        for m_lbl, m_val in prof.monthly_fuel_json.items():
            monthly_points.append(
                MonthlyFuelPointSchema(month_label=m_lbl, volume=round(float(m_val), 1))
            )

    recent_refuels: list[RecentRefuelItemSchema] = []
    extra_attrs: dict[str, Any] = (
        dict(prof.extra_profile_json) if (prof and prof.extra_profile_json) else {}
    )

    if v_item.fuel_type == FuelType.CNG:
        c_stmt = select(CngTransaction).where(CngTransaction.vehicle_id == vehicle_id)
        if start_date is not None:
            c_stmt = c_stmt.where(CngTransaction.refuel_date >= start_date)
        if end_date is not None:
            c_stmt = c_stmt.where(CngTransaction.refuel_date <= end_date)
        txs = list(
            (
                await session.execute(
                    c_stmt.order_by(CngTransaction.refuel_date.desc(), CngTransaction.id.desc())
                )
            )
            .scalars()
            .all()
        )
        if not monthly_points and txs:
            by_m: dict[int, float] = {}
            for t in txs:
                by_m[t.refuel_date.month] = by_m.get(t.refuel_date.month, 0.0) + t.volume_m3
            for m_num in sorted(by_m.keys()):
                monthly_points.append(
                    MonthlyFuelPointSchema(
                        month_label=TR_MONTH_NAMES.get(m_num, f"Ay {m_num}"),
                        volume=round(by_m[m_num], 1),
                    )
                )
        for t in txs[:25]:
            if t.extra_attrs_json:
                for ek, ev in t.extra_attrs_json.items():
                    extra_attrs.setdefault(ek, ev)
            recent_refuels.append(
                RecentRefuelItemSchema(
                    tx_id=t.id,
                    timestamp_label=t.refuel_date.isoformat(),
                    location_name=t.garage_name,
                    volume=round(t.volume_m3, 1),
                    unit="m³",
                    odometer_km=t.odometer_km,
                    metric_label=(
                        f"{t.consumption_m3_per_100km:.1f} m³/100km"
                        if t.consumption_m3_per_100km is not None
                        else t.odometer_status
                    ),
                )
            )
    else:
        d_stmt = select(DieselTransaction).where(DieselTransaction.vehicle_id == vehicle_id)
        if start_date is not None:
            d_stmt = d_stmt.where(
                func.date(DieselTransaction.refuel_timestamp) >= start_date.isoformat()
            )
        if end_date is not None:
            d_stmt = d_stmt.where(
                func.date(DieselTransaction.refuel_timestamp) <= end_date.isoformat()
            )
        txs_d = list(
            (
                await session.execute(
                    d_stmt.order_by(
                        DieselTransaction.refuel_timestamp.desc(), DieselTransaction.id.desc()
                    )
                )
            )
            .scalars()
            .all()
        )
        if not monthly_points and txs_d:
            by_m_d: dict[int, float] = {}
            for td in txs_d:
                by_m_d[td.refuel_timestamp.month] = (
                    by_m_d.get(td.refuel_timestamp.month, 0.0) + td.volume_liters
                )
            for m_num in sorted(by_m_d.keys()):
                monthly_points.append(
                    MonthlyFuelPointSchema(
                        month_label=TR_MONTH_NAMES.get(m_num, f"Ay {m_num}"),
                        volume=round(by_m_d[m_num], 1),
                    )
                )
        for td in txs_d[:25]:
            if td.extra_attrs_json:
                for ek, ev in td.extra_attrs_json.items():
                    extra_attrs.setdefault(ek, ev)
            recent_refuels.append(
                RecentRefuelItemSchema(
                    tx_id=td.id,
                    timestamp_label=td.refuel_timestamp.strftime("%Y-%m-%d %H:%M"),
                    location_name=td.station_name,
                    volume=round(td.volume_liters, 1),
                    unit="L",
                    odometer_km=td.odometer_km,
                    metric_label=(
                        f"Δt: {td.delta_hours:.1f} saat"
                        if td.delta_hours is not None
                        else "İlk Dolum"
                    ),
                )
            )

    route_rows = (
        (
            await session.execute(
                select(VehicleRouteSummary)
                .where(VehicleRouteSummary.vehicle_id == vehicle_id)
                .order_by(VehicleRouteSummary.trips_12d.desc())
            )
        )
        .scalars()
        .all()
    )

    driver_rows = (
        (
            await session.execute(
                select(VehicleDriverSummary)
                .where(VehicleDriverSummary.vehicle_id == vehicle_id)
                .order_by(VehicleDriverSummary.trips_12d.desc())
            )
        )
        .scalars()
        .all()
    )

    return Vehicle360DossierResponse(
        vehicle=v_item,
        inspection_reasons_tr=reasons_map.get(vehicle_id, []),
        monthly_fuel=monthly_points,
        routes=[
            VehicleRouteItemSchema(
                route_no=r.route_no,
                route_id=r.route_id,
                route_length_km=r.route_length_km,
                trips_12d=r.trips_12d,
                passengers_12d=r.passengers_12d,
                trip_km_12d=r.trip_km_12d,
                est_passengers_9m=r.est_passengers_9m,
                est_km_9m=r.est_km_9m,
                distinct_drivers_12d=r.distinct_drivers_12d,
                zero_km_trips=r.zero_km_trips,
                data_note=r.data_note,
            )
            for r in route_rows
        ],
        drivers=[
            VehicleDriverItemSchema(
                driver_code=d.driver_code,
                routes_csv=d.routes_csv,
                trips_12d=d.trips_12d,
                passengers_12d=d.passengers_12d,
                trip_km_12d=d.trip_km_12d,
                active_days=d.active_days,
                first_seen=d.first_seen,
                last_seen=d.last_seen,
            )
            for d in driver_rows
        ],
        recent_refuels=recent_refuels,
        extra_attributes=extra_attrs,
    )


@router.get("/executive-intelligence", response_model=ExecutiveIntelligenceResponse)
async def get_executive_intelligence(
    session: DbSessionDep,
    start_date: date | None = None,
    end_date: date | None = None,
) -> ExecutiveIntelligenceResponse:
    """
    Kohort/emsal kıyaslaması (kronik yüksek tüketen araçlar), depo kapasite zarfı aşımı,
    mevsimsel filo dalgası ayrıştırması, atölye vs. işletme yönlendirme matrisi ve
    IPCC/DEFRA karbon (CO2e) + yolcu verimliliği özetini döner.
    """
    vehicles = list((await session.execute(select(Vehicle))).scalars().all())
    if not vehicles:
        empty_carbon = compute_carbon_impact(0.0, 0.0)
        return ExecutiveIntelligenceResponse(
            telemetry_coverage="FUEL_ONLY",
            seasonal_adjustment_available=False,
            carbon_impact=CarbonImpactSchema(**empty_carbon),
            passenger_efficiency=PassengerEfficiencySummarySchema(
                passenger_data_available=False,
                vehicles_with_passenger_data=0,
                total_estimated_passengers=0,
                note_tr="Henüz araç ve ikmal verisi bulunmuyor.",
            ),
            chronic_peer_outliers=[],
            tank_envelope_findings=[],
            seasonal_waves=[],
            action_attributions=[],
        )

    vehicles_df = pd.DataFrame(
        [
            {
                "id": v.id,
                "plate_number": v.plate_number,
                "fuel_type": v.fuel_type,
                "body_type": v.body_type,
                "model": v.model,
                "current_garage": v.current_garage,
                "tank_capacity": v.tank_capacity,
            }
            for v in vehicles
        ]
    )

    cng_stmt = select(CngTransaction)
    dsl_stmt = select(DieselTransaction)
    if start_date is not None:
        cng_stmt = cng_stmt.where(CngTransaction.refuel_date >= start_date)
        dsl_stmt = dsl_stmt.where(
            func.date(DieselTransaction.refuel_timestamp) >= start_date.isoformat()
        )
    if end_date is not None:
        cng_stmt = cng_stmt.where(CngTransaction.refuel_date <= end_date)
        dsl_stmt = dsl_stmt.where(
            func.date(DieselTransaction.refuel_timestamp) <= end_date.isoformat()
        )

    cng_rows = list((await session.execute(cng_stmt)).scalars().all())
    dsl_rows = list((await session.execute(dsl_stmt)).scalars().all())

    cng_df = (
        pd.DataFrame(
            [
                {
                    "id": r.id,
                    "vehicle_id": r.vehicle_id,
                    "refuel_date": r.refuel_date,
                    "garage_name": r.garage_name,
                    "volume_m3": r.volume_m3,
                    "delta_km": r.delta_km,
                    "consumption_m3_per_100km": r.consumption_m3_per_100km,
                }
                for r in cng_rows
            ]
        )
        if cng_rows
        else pd.DataFrame()
    )

    dsl_df = (
        pd.DataFrame(
            [
                {
                    "id": r.id,
                    "vehicle_id": r.vehicle_id,
                    "refuel_timestamp": r.refuel_timestamp,
                    "station_name": r.station_name,
                    "volume_liters": r.volume_liters,
                }
                for r in dsl_rows
            ]
        )
        if dsl_rows
        else pd.DataFrame()
    )

    all_anoms = [
        a
        for a in (await session.execute(select(AnomalyDetection))).scalars().all()
        if _is_anomaly_in_window(a, start_date, end_date)
    ]

    excess_cng = sum(
        float(a.estimated_excess_fuel or 0.0)
        for a in all_anoms
        if a.engine_type == FuelType.CNG.value
    )
    excess_diesel = sum(
        float(a.estimated_excess_fuel or 0.0)
        for a in all_anoms
        if a.engine_type == FuelType.DIESEL.value
    )
    carbon = compute_carbon_impact(excess_cng, excess_diesel)

    flagged_vids = {int(a.vehicle_id) for a in all_anoms}
    chronic_list = detect_chronic_peer_outliers(
        vehicles_df=vehicles_df,
        cng_tx_df=cng_df,
        diesel_tx_df=dsl_df,
        flagged_vehicle_ids=flagged_vids,
    )
    tank_findings = detect_tank_envelope_violations(
        vehicles_df=vehicles_df,
        cng_tx_df=cng_df,
        diesel_tx_df=dsl_df,
    )
    seasonal_waves, wave_map = compute_seasonal_fleet_waves(cng_df)

    op_profiles = {
        int(p.vehicle_id): p
        for p in (await session.execute(select(VehicleOperationalProfile))).scalars().all()
    }
    has_full_telemetry = any(
        (p.distinct_routes_count > 0 or p.distinct_drivers_count > 0 or p.est_passengers_9m > 0)
        for p in op_profiles.values()
    )

    # Yolcu başına verimlilik (yalnızca yolcu verisi doğrulanmış araçlar üzerinden)
    pass_vehicles = [p for p in op_profiles.values() if p.est_passengers_9m > 0]
    total_passengers = sum(int(p.est_passengers_9m) for p in pass_vehicles)
    cng_vol_by_vid: dict[int, float] = {}
    for r in cng_rows:
        cng_vol_by_vid[r.vehicle_id] = cng_vol_by_vid.get(r.vehicle_id, 0.0) + float(r.volume_m3)
    dsl_vol_by_vid: dict[int, float] = {}
    for r in dsl_rows:
        dsl_vol_by_vid[r.vehicle_id] = dsl_vol_by_vid.get(r.vehicle_id, 0.0) + float(
            r.volume_liters
        )

    veh_by_id = {v.id: v for v in vehicles}
    cng_pass_sum = sum(
        p.est_passengers_9m
        for p in pass_vehicles
        if veh_by_id.get(p.vehicle_id) and veh_by_id[p.vehicle_id].fuel_type == FuelType.CNG.value
    )
    cng_vol_for_pass = sum(
        cng_vol_by_vid.get(p.vehicle_id, 0.0)
        for p in pass_vehicles
        if veh_by_id.get(p.vehicle_id) and veh_by_id[p.vehicle_id].fuel_type == FuelType.CNG.value
    )
    dsl_pass_sum = sum(
        p.est_passengers_9m
        for p in pass_vehicles
        if veh_by_id.get(p.vehicle_id)
        and veh_by_id[p.vehicle_id].fuel_type == FuelType.DIESEL.value
    )
    dsl_vol_for_pass = sum(
        dsl_vol_by_vid.get(p.vehicle_id, 0.0)
        for p in pass_vehicles
        if veh_by_id.get(p.vehicle_id)
        and veh_by_id[p.vehicle_id].fuel_type == FuelType.DIESEL.value
    )

    pass_eff = PassengerEfficiencySummarySchema(
        passenger_data_available=len(pass_vehicles) > 0,
        vehicles_with_passenger_data=len(pass_vehicles),
        total_estimated_passengers=total_passengers,
        cng_m3_per_1000_passengers=(
            round((cng_vol_for_pass / cng_pass_sum) * 1000.0, 2)
            if cng_pass_sum > 0 and cng_vol_for_pass > 0
            else None
        ),
        diesel_liters_per_1000_passengers=(
            round((dsl_vol_for_pass / dsl_pass_sum) * 1000.0, 2)
            if dsl_pass_sum > 0 and dsl_vol_for_pass > 0
            else None
        ),
        note_tr=(
            f"Yolcu sayımı bulunan {len(pass_vehicles)} otobüsün verisi üzerinden 1.000 yolcu başına yakıt yoğunluğu hesaplandı."
            if len(pass_vehicles) > 0
            else "Sefer/yolcu tablosu yüklenmediğinden yolcu başına verimlilik hesaplanmadı; yalnızca yakıt verileri kullanıldı."
        ),
    )

    # Atölye vs. İşletme Yönlendirme Matrisi
    anoms_by_vid: dict[int, list[AnomalyDetection]] = {}
    for a in all_anoms:
        anoms_by_vid.setdefault(int(a.vehicle_id), []).append(a)

    chronic_by_vid = {c.vehicle_id: c for c in chronic_list}
    tank_vids = {t.vehicle_id for t in tank_findings}
    candidate_vids = sorted(set(anoms_by_vid.keys()) | set(chronic_by_vid.keys()) | tank_vids)

    latest_wave_pct = seasonal_waves[-1].wave_pct if seasonal_waves else None
    attributions: list[VehicleActionAttributionSchema] = []
    for vid in candidate_vids:
        v = veh_by_id.get(vid)
        if not v:
            continue
        v_anoms = anoms_by_vid.get(vid, [])
        seen_rules: list[str] = []
        for a in v_anoms:
            for r_code in a.triggered_rules_json:
                if r_code not in seen_rules:
                    seen_rules.append(r_code)
        v_excess = sum(float(a.estimated_excess_fuel or 0.0) for a in v_anoms)
        chronic_item = chronic_by_vid.get(vid)
        if v_excess <= 0.0 and chronic_item is not None:
            v_excess = chronic_item.estimated_excess_volume

        prof = op_profiles.get(vid)
        attr = classify_vehicle_action_attribution(
            vehicle_id=vid,
            plate_number=v.plate_number,
            fuel_type=v.fuel_type,
            garage_name=v.current_garage,
            distinct_rules=seen_rules,
            anomaly_count=len(v_anoms),
            estimated_excess_fuel=v_excess,
            is_chronic_peer_outlier=(chronic_item is not None),
            has_tank_violation=(vid in tank_vids),
            distinct_drivers_count=(prof.distinct_drivers_count if prof else 0),
            distinct_routes_count=(prof.distinct_routes_count if prof else 0),
            fleet_wave_pct=(latest_wave_pct if v.fuel_type == FuelType.CNG.value else None),
            vehicle_excess_pct=(chronic_item.excess_pct_over_peers if chronic_item else None),
        )
        attributions.append(
            VehicleActionAttributionSchema(
                vehicle_id=attr.vehicle_id,
                plate_number=attr.plate_number,
                fuel_type=attr.fuel_type,
                garage_name=attr.garage_name,
                attribution_category=attr.attribution_category,
                attribution_label_tr=attr.attribution_label_tr,
                confidence_note_tr=attr.confidence_note_tr,
                primary_evidence_tr=attr.primary_evidence_tr,
                recommended_unit_tr=attr.recommended_unit_tr,
                estimated_excess_fuel=attr.estimated_excess_fuel,
                fuel_unit=attr.fuel_unit,
                fleet_wave_pct=attr.fleet_wave_pct,
                vehicle_net_excess_pct=attr.vehicle_net_excess_pct,
            )
        )

    attributions.sort(key=lambda x: x.estimated_excess_fuel, reverse=True)

    return ExecutiveIntelligenceResponse(
        telemetry_coverage="FULL_OPERATIONAL" if has_full_telemetry else "FUEL_ONLY",
        seasonal_adjustment_available=len(seasonal_waves) > 0,
        carbon_impact=CarbonImpactSchema(**carbon),
        passenger_efficiency=pass_eff,
        chronic_peer_outliers=[
            PeerBenchmarkFindingSchema(
                vehicle_id=c.vehicle_id,
                plate_number=c.plate_number,
                fuel_type=c.fuel_type,
                cohort_label=c.cohort_label,
                garage_name=c.garage_name,
                tx_count=c.tx_count,
                vehicle_median_metric=c.vehicle_median_metric,
                cohort_median_metric=c.cohort_median_metric,
                metric_unit=c.metric_unit,
                excess_pct_over_peers=c.excess_pct_over_peers,
                shrunk_robust_z=c.shrunk_robust_z,
                estimated_excess_volume=c.estimated_excess_volume,
                volume_unit=c.volume_unit,
                has_self_spc_anomaly=c.has_self_spc_anomaly,
                plain_summary_tr=c.plain_summary_tr,
            )
            for c in chronic_list[:25]
        ],
        tank_envelope_findings=[
            TankEnvelopeFindingSchema(
                tx_id=t.tx_id,
                vehicle_id=t.vehicle_id,
                plate_number=t.plate_number,
                fuel_type=t.fuel_type,
                timestamp_label=t.timestamp_label,
                location_name=t.location_name,
                finding_kind=t.finding_kind,
                observed_volume=t.observed_volume,
                reference_envelope=t.reference_envelope,
                volume_unit=t.volume_unit,
                delta_minutes=t.delta_minutes,
                plain_summary_tr=t.plain_summary_tr,
            )
            for t in tank_findings
        ],
        seasonal_waves=[
            SeasonalWavePointSchema(
                period_label=w.period_label,
                fuel_type=w.fuel_type,
                active_vehicle_count=w.active_vehicle_count,
                fleet_median_metric=w.fleet_median_metric,
                baseline_fleet_metric=w.baseline_fleet_metric,
                wave_pct=w.wave_pct,
                interpretation_tr=w.interpretation_tr,
            )
            for w in seasonal_waves
        ],
        action_attributions=attributions[:40],
    )
