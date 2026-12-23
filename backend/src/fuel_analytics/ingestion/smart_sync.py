from __future__ import annotations

import hashlib
import time
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from fuel_analytics.core.config import Settings, get_settings
from fuel_analytics.db.models import (
    CngTransaction,
    DieselTransaction,
    IngestionBatch,
    QuarantineRecord,
    Vehicle,
    VehicleDriverSummary,
    VehicleOperationalProfile,
    VehicleRouteSummary,
)
from fuel_analytics.domain.enums import (
    FuelType,
    IngestionStatus,
    OdometerStatus,
    QuarantineSeverity,
    SourceFileType,
)
from fuel_analytics.ingestion.column_mapper import (
    ColumnMappingInsight,
    _clean_slug,
    inspect_headers,
    map_raw_row,
    normalize_plate,
)
from fuel_analytics.ingestion.monotonicity import apply_odometer_monotonicity_filter
from fuel_analytics.ingestion.quality_scorer import refresh_vehicle_quality_scores
from fuel_analytics.ingestion.reconciler import reconcile_fleet_summary
from fuel_analytics.ingestion.validators import (
    CngRawRowSchema,
    DieselRawRowSchema,
    QuarantineEntry,
    _is_summary_footer_row,
    compute_cng_fingerprint,
    compute_diesel_fingerprint,
    parse_tr_number,
    validate_cng_rows_detailed,
    validate_diesel_rows_detailed,
    validate_fleet_summary_rows,
)
from fuel_analytics.ingestion.workbook_parser import ParsedSheetBundle, parse_workbook_bundles

MONTH_KEYS_ORDER = [
    ("ocak", "Ocak"),
    ("subat", "Şubat"),
    ("mart", "Mart"),
    ("nisan", "Nisan"),
    ("mayis", "Mayıs"),
    ("haziran", "Haziran"),
    ("temmuz", "Temmuz"),
    ("agustos", "Ağustos"),
    ("eylul", "Eylül"),
    ("ekim", "Ekim"),
    ("kasim", "Kasım"),
    ("aralik", "Aralık"),
]


@dataclass(frozen=True, slots=True)
class DiffChangeSample:
    """Kullanıcıya önizlemede ve raporda gösterilecek tekil değişiklik örneği."""

    action: str  # INSERT | UPDATE | QUARANTINE
    key_label: str
    summary_tr: str


@dataclass(frozen=True, slots=True)
class SheetDetectionDTO:
    """Excel çalışma kitabındaki tek bir sayfanın tespit özeti."""

    sheet_name: str
    detected_kind: str
    detected_label_tr: str
    row_count: int
    header_row_index: int
    processed: bool


@dataclass(frozen=True, slots=True)
class SmartImportReportDTO:
    """Akıllı Excel/CSV aktarımının (veya önizlemesinin) tam ayrıştırma raporu."""

    file_name: str
    source_type: SourceFileType
    dry_run: bool
    total_rows_in_file: int
    in_file_duplicates_collapsed: int
    inserted_count: int
    updated_count: int
    unchanged_skipped_count: int
    quarantined_count: int
    duration_ms: float
    samples: list[DiffChangeSample] = field(default_factory=list)
    sheets_detected: list[SheetDetectionDTO] = field(default_factory=list)
    column_mappings: list[ColumnMappingInsight] = field(default_factory=list)
    new_extra_columns: list[str] = field(default_factory=list)
    inactive_empty_count: int = 0
    missing_odometer_preserved_count: int = 0
    rejected_quarantine_count: int = 0
    isolated_warning_count: int = 0
    row_accounting_balanced: bool = True
    quarantine_breakdown: dict[str, int] = field(default_factory=dict)


def _safe_float(val: Any, default: float = 0.0) -> float:
    parsed = parse_tr_number(val)
    return parsed if parsed is not None else default


def _safe_int(val: Any, default: int = 0) -> int:
    if val is None or val != val:
        return default
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return default


def _parse_fuel_enum(raw_val: Any) -> FuelType:
    txt = str(raw_val or "").strip().upper()
    if txt in {"CNG", "GAZ", "DOGALGAZ", "DOĞALGAZ", "M3", "M³"}:
        return FuelType.CNG
    return FuelType.DIESEL


class SmartExcelSyncService:
    """
    Çok sayfalı Excel çalışma kitaplarını, farklı adlandırılmış eş anlamlı kolonları,
    yeni ek başlıkları ve sefer/operasyon verilerini tekilleştirerek aktaran akıllı motor.
    """

    def __init__(self, session: AsyncSession, settings: Settings | None = None) -> None:
        self._session = session
        self._settings = settings or get_settings()

    async def process_file(
        self,
        file_name: str,
        content: bytes,
        source_type: SourceFileType = SourceFileType.AUTO_WORKBOOK,
        dry_run: bool = False,
        sheet_name: str | None = None,
    ) -> SmartImportReportDTO:
        t0 = time.perf_counter()
        bundles = parse_workbook_bundles(file_name, content)

        # Hangi sayfaların işleneceğini belirle
        selected_bundles = self._select_bundles(bundles, source_type, sheet_name)
        selected_names = {b.sheet_name for b in selected_bundles}

        sheet_dtos = [
            SheetDetectionDTO(
                sheet_name=b.sheet_name,
                detected_kind=b.detected_kind,
                detected_label_tr=b.detected_label_tr,
                row_count=b.row_count,
                header_row_index=b.header_row_index,
                processed=(b.sheet_name in selected_names),
            )
            for b in bundles
        ]

        # Birleşik başlık analizi (tekrarsız)
        col_insights: list[ColumnMappingInsight] = []
        seen_raw_hdr: set[str] = set()
        new_extra_cols: list[str] = []
        seen_extra: set[str] = set()
        for b in selected_bundles or bundles:
            for ins in b.column_insights:
                if ins.raw_header not in seen_raw_hdr:
                    seen_raw_hdr.add(ins.raw_header)
                    col_insights.append(ins)
                if ins.match_type == "NEW_EXTRA" and ins.raw_header not in seen_extra:
                    seen_extra.add(ins.raw_header)
                    new_extra_cols.append(ins.raw_header)

        # İşlem sırası: Önce araç özetleri, sonra ikmal tabloları, sonra aylık ve sefer profilleri
        order_priority = {
            "FLEET_SUMMARY": 1,
            "CNG_TRANSACTIONS": 2,
            "DIESEL_TRANSACTIONS": 3,
            "MONTHLY_TOTALS": 4,
            "OPS_VEHICLE_SUMMARY": 5,
            "OPS_VEHICLE_ROUTES": 6,
            "OPS_DRIVER_USAGE": 7,
        }
        ordered = sorted(selected_bundles, key=lambda x: order_priority.get(x.detected_kind, 99))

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
        merged_q_breakdown: Counter[str] = Counter()
        agg_samples: list[DiffChangeSample] = []

        for b in ordered:
            kind = b.detected_kind
            # Kullanıcı açıkça belirli bir tip seçmişse ve tek sayfa ise o tipi zorla
            if source_type not in (
                SourceFileType.AUTO_WORKBOOK,
                SourceFileType.OPERATIONS_TELEMETRY,
            ):
                if kind not in ("CNG_TRANSACTIONS", "DIESEL_TRANSACTIONS", "FLEET_SUMMARY"):
                    kind = source_type.value

            if kind == "FLEET_SUMMARY":
                sub_rep = await self._sync_fleet_summary(
                    f"{file_name} [{b.sheet_name}]",
                    b.records,
                    dry_run,
                    time.perf_counter(),
                    default_fuel_hint=b.inferred_fuel_hint,
                    default_period_hint=b.inferred_period_label,
                )
            elif kind == "CNG_TRANSACTIONS":
                sub_rep = await self._sync_cng(
                    f"{file_name} [{b.sheet_name}]", b.records, dry_run, time.perf_counter()
                )
            elif kind == "DIESEL_TRANSACTIONS":
                sub_rep = await self._sync_diesel(
                    f"{file_name} [{b.sheet_name}]", b.records, dry_run, time.perf_counter()
                )
            elif kind in (
                "MONTHLY_TOTALS",
                "OPS_VEHICLE_SUMMARY",
                "OPS_VEHICLE_ROUTES",
                "OPS_DRIVER_USAGE",
            ):
                sub_rep = await self._sync_operational_sheet(b, dry_run)
            else:
                continue

            tot_rows += sub_rep.total_rows_in_file
            tot_dups += sub_rep.in_file_duplicates_collapsed
            tot_ins += sub_rep.inserted_count
            tot_upd += sub_rep.updated_count
            tot_unch += sub_rep.unchanged_skipped_count
            tot_quar += sub_rep.quarantined_count
            tot_inactive += sub_rep.inactive_empty_count
            tot_missing_odo += sub_rep.missing_odometer_preserved_count
            tot_rejected += sub_rep.rejected_quarantine_count
            tot_isolated += sub_rep.isolated_warning_count
            if not sub_rep.row_accounting_balanced:
                all_balanced = False
            merged_q_breakdown.update(sub_rep.quarantine_breakdown)
            for smp in sub_rep.samples:
                if len(agg_samples) < 12:
                    agg_samples.append(smp)

        if not dry_run:
            await refresh_vehicle_quality_scores(self._session)

        computed_balanced = all_balanced and (
            tot_rows == tot_ins + tot_upd + tot_unch + tot_dups + tot_inactive + tot_rejected
        )
        elapsed = round((time.perf_counter() - t0) * 1000.0, 2)
        return SmartImportReportDTO(
            file_name=file_name,
            source_type=source_type,
            dry_run=dry_run,
            total_rows_in_file=tot_rows,
            in_file_duplicates_collapsed=tot_dups,
            inserted_count=tot_ins,
            updated_count=tot_upd,
            unchanged_skipped_count=tot_unch,
            quarantined_count=tot_quar,
            duration_ms=elapsed,
            samples=agg_samples,
            sheets_detected=sheet_dtos,
            column_mappings=col_insights,
            new_extra_columns=new_extra_cols,
            inactive_empty_count=tot_inactive,
            missing_odometer_preserved_count=tot_missing_odo,
            rejected_quarantine_count=tot_rejected,
            isolated_warning_count=tot_isolated,
            row_accounting_balanced=computed_balanced,
            quarantine_breakdown=dict(merged_q_breakdown),
        )

    def _select_bundles(
        self,
        bundles: list[ParsedSheetBundle],
        source_type: SourceFileType,
        sheet_name: str | None,
    ) -> list[ParsedSheetBundle]:
        if sheet_name:
            matched = [b for b in bundles if b.sheet_name == sheet_name]
            if matched:
                return matched

        actionable_kinds = {
            "FLEET_SUMMARY",
            "CNG_TRANSACTIONS",
            "DIESEL_TRANSACTIONS",
            "MONTHLY_TOTALS",
            "OPS_VEHICLE_SUMMARY",
            "OPS_VEHICLE_ROUTES",
            "OPS_DRIVER_USAGE",
        }

        if source_type == SourceFileType.AUTO_WORKBOOK:
            return [b for b in bundles if b.detected_kind in actionable_kinds]

        if source_type == SourceFileType.OPERATIONS_TELEMETRY:
            ops = [
                b
                for b in bundles
                if b.detected_kind
                in (
                    "OPS_VEHICLE_SUMMARY",
                    "OPS_VEHICLE_ROUTES",
                    "OPS_DRIVER_USAGE",
                    "MONTHLY_TOTALS",
                )
            ]
            return ops or bundles[:1]

        # Kullanıcı spesifik olarak CNG / DIESEL / FLEET_SUMMARY seçtiyse o türdeki sayfaları bul
        exact = [b for b in bundles if b.detected_kind == source_type.value]
        if exact:
            return exact
        return bundles[:1]

    async def process_records(
        self,
        file_name: str,
        raw_rows: list[dict[str, Any]],
        source_type: SourceFileType,
        dry_run: bool = False,
    ) -> SmartImportReportDTO:
        t0 = time.perf_counter()
        headers = list(raw_rows[0].keys()) if raw_rows else []
        insights = inspect_headers(headers)
        extra_cols = [i.raw_header for i in insights if i.match_type == "NEW_EXTRA"]

        if source_type == SourceFileType.FLEET_SUMMARY:
            res = await self._sync_fleet_summary(file_name, raw_rows, dry_run, t0)
        elif source_type == SourceFileType.CNG_TRANSACTIONS:
            res = await self._sync_cng(file_name, raw_rows, dry_run, t0)
        else:
            res = await self._sync_diesel(file_name, raw_rows, dry_run, t0)

        if not dry_run:
            await refresh_vehicle_quality_scores(self._session)

        return SmartImportReportDTO(
            file_name=res.file_name,
            source_type=res.source_type,
            dry_run=res.dry_run,
            total_rows_in_file=res.total_rows_in_file,
            in_file_duplicates_collapsed=res.in_file_duplicates_collapsed,
            inserted_count=res.inserted_count,
            updated_count=res.updated_count,
            unchanged_skipped_count=res.unchanged_skipped_count,
            quarantined_count=res.quarantined_count,
            duration_ms=res.duration_ms,
            samples=res.samples,
            sheets_detected=[],
            column_mappings=insights,
            new_extra_columns=extra_cols,
            inactive_empty_count=res.inactive_empty_count,
            missing_odometer_preserved_count=res.missing_odometer_preserved_count,
            rejected_quarantine_count=res.rejected_quarantine_count,
            isolated_warning_count=res.isolated_warning_count,
            row_accounting_balanced=res.row_accounting_balanced,
            quarantine_breakdown=res.quarantine_breakdown,
        )

    async def _create_audit_batch(
        self,
        file_name: str,
        source_type: SourceFileType,
        total_rows: int,
        valid_changed: int,
        quarantined: int,
        skipped: int,
        duration_ms: float,
    ) -> int:
        unique_hash = hashlib.sha256(
            f"SMART:{source_type.value}:{file_name}:{time.time_ns()}".encode()
        ).hexdigest()
        batch = IngestionBatch(
            file_name=file_name[:250],
            file_sha256=unique_hash,
            source_type=source_type.value,
            status=(
                IngestionStatus.COMPLETED_WITH_WARNINGS.value
                if quarantined > 0
                else IngestionStatus.COMPLETED.value
            ),
            total_rows=total_rows,
            valid_rows=valid_changed,
            quarantined_rows=quarantined,
            duplicate_rows_skipped=skipped,
            duration_ms=duration_ms,
        )
        self._session.add(batch)
        await self._session.flush()
        return batch.id

    async def _persist_quarantine(
        self, batch_id: int, source_type: SourceFileType, entries: list[QuarantineEntry]
    ) -> None:
        for e in entries:
            self._session.add(
                QuarantineRecord(
                    batch_id=batch_id,
                    source_type=source_type.value,
                    row_index=e.row_index,
                    plate_hint=e.plate_hint,
                    raw_row_json=e.raw_row,
                    error_code=e.error_code,
                    severity=e.severity.value,
                    error_message_tr=e.error_message_tr,
                )
            )

    async def _upsert_operational_meta_from_summary(
        self, raw_rows: list[dict[str, Any]], vehicles_by_plate: dict[str, Vehicle]
    ) -> None:
        """Özet sayfalardaki 'Son alımdaki KM' ve 'Yakıt alınan istasyonlar' gibi ek alanları 360° profile işler."""
        existing_profiles = {
            p.vehicle_id: p
            for p in (await self._session.execute(select(VehicleOperationalProfile)))
            .scalars()
            .all()
        }
        known = {"plate_number", "station_name", "odometer_km"}
        for raw in raw_rows:
            if _is_summary_footer_row(raw):
                continue
            mapped, extra = map_raw_row(raw, known)
            plate = normalize_plate(mapped.get("plate_number"))
            v = vehicles_by_plate.get(plate)
            if v is None:
                continue
            prof = existing_profiles.get(v.id)
            if prof is None:
                prof = VehicleOperationalProfile(vehicle_id=v.id, plate_number=plate)
                self._session.add(prof)
                existing_profiles[v.id] = prof

            st = mapped.get("station_name")
            if st and str(st).strip():
                prof.stations_visited = str(st).strip()[:250]
            km = _safe_float(mapped.get("odometer_km"), -1.0)
            if km > 0:
                prof.latest_odometer_km = km
            if extra:
                merged = dict(prof.extra_profile_json or {})
                for ek, ev in extra.items():
                    if isinstance(ev, (date, datetime)):
                        merged[ek] = ev.isoformat()
                    else:
                        merged[ek] = ev
                prof.extra_profile_json = merged

    async def _sync_operational_sheet(
        self, bundle: ParsedSheetBundle, dry_run: bool
    ) -> SmartImportReportDTO:
        """Aylık Toplamlar, Araç Özeti, Araç ve Hatlar ve Şoför Kullanımı sayfalarını senkronize eder."""
        t0 = time.perf_counter()
        kind = bundle.detected_kind
        all_vehicles = {
            v.plate_number: v
            for v in (await self._session.execute(select(Vehicle))).scalars().all()
        }
        existing_profiles = {
            p.plate_number: p
            for p in (await self._session.execute(select(VehicleOperationalProfile)))
            .scalars()
            .all()
        }

        inserted = 0
        updated = 0
        unchanged = 0
        samples: list[DiffChangeSample] = []

        if kind in ("MONTHLY_TOTALS", "OPS_VEHICLE_SUMMARY"):
            for raw in bundle.records:
                if _is_summary_footer_row(raw):
                    continue
                slug_row = {
                    _clean_slug(str(k)): v for k, v in raw.items() if v == v and v is not None
                }
                plate = normalize_plate(slug_row.get("plaka") or slug_row.get("plaka_kaynak"))
                if not plate:
                    continue

                fuel_enum = _parse_fuel_enum(slug_row.get("yakit") or slug_row.get("birim"))
                veh = all_vehicles.get(plate)
                if veh is None:
                    inserted += 1
                    brand_val = str(
                        slug_row.get("marka_envanter")
                        or slug_row.get("marka")
                        or ("Karsan" if fuel_enum == FuelType.CNG else "Mercedes-Benz")
                    )
                    model_val = str(
                        slug_row.get("model_envanter")
                        or slug_row.get("model")
                        or ("Atak CNG" if fuel_enum == FuelType.CNG else "Conecto Körüklü")
                    )
                    mfg = _safe_int(slug_row.get("model_yili"), 0) or None
                    if not dry_run:
                        veh = Vehicle(
                            plate_number=plate,
                            brand=brand_val,
                            model=model_val,
                            fuel_type=fuel_enum.value,
                            body_type="Standart" if fuel_enum == FuelType.CNG else "Körüklü",
                            manufacture_year=mfg,
                            current_garage="Merkez Garaj",
                        )
                        self._session.add(veh)
                        await self._session.flush()
                        all_vehicles[plate] = veh
                else:
                    updated += 1
                    if not dry_run:
                        if slug_row.get("marka_envanter") and veh.brand in (
                            "Bilinmiyor",
                            "Karsan",
                            "Mercedes-Benz",
                        ):
                            veh.brand = str(slug_row["marka_envanter"])
                        if slug_row.get("model_envanter"):
                            veh.model = str(slug_row["model_envanter"])
                        mfg = _safe_int(slug_row.get("model_yili"), 0)
                        if mfg >= 1990:
                            veh.manufacture_year = mfg

                if len(samples) < 8:
                    samples.append(
                        DiffChangeSample(
                            action="UPDATE" if plate in existing_profiles else "INSERT",
                            key_label=f"{plate} [{bundle.sheet_name}]",
                            summary_tr=(
                                "9 aylık yakıt dağılımı eşleştirildi"
                                if kind == "MONTHLY_TOTALS"
                                else f"Sefer & yolcu özeti bağlandı ({_safe_int(slug_row.get('sefer_12_gun'))} sefer)"
                            ),
                        )
                    )

                if not dry_run and veh is not None:
                    prof = existing_profiles.get(plate)
                    if prof is None:
                        prof = VehicleOperationalProfile(vehicle_id=veh.id, plate_number=plate)
                        self._session.add(prof)
                        existing_profiles[plate] = prof

                    if kind == "MONTHLY_TOTALS":
                        months_dict = dict(prof.monthly_fuel_json or {})
                        for m_slug, m_label in MONTH_KEYS_ORDER:
                            if m_slug in slug_row:
                                months_dict[m_label] = round(_safe_float(slug_row[m_slug]), 2)
                        prof.monthly_fuel_json = months_dict
                        tot_p = _safe_float(slug_row.get("donem_toplami"), -1.0)
                        if tot_p > 0:
                            prof.nine_month_fuel_volume = round(tot_p, 2)
                    else:
                        prof.route_codes_csv = str(slug_row.get("gorev_yaptigi_hat_id_ler") or "")
                        prof.distinct_routes_count = _safe_int(slug_row.get("farkli_hat_id_12_gun"))
                        prof.distinct_drivers_count = _safe_int(slug_row.get("farkli_sofor_12_gun"))
                        prof.trips_12d = _safe_int(slug_row.get("sefer_12_gun"))
                        prof.passengers_12d = _safe_int(slug_row.get("yolcu_12_gun"))
                        prof.trip_km_12d = round(_safe_float(slug_row.get("sefer_km_12_gun")), 2)
                        prof.trip_minutes_12d = round(_safe_float(slug_row.get("dakika_12_gun")), 2)
                        prof.active_days_12d = _safe_int(slug_row.get("aktif_gun_12_gun"))
                        prof.est_trips_9m = _safe_int(slug_row.get("tahmini_sefer_sayisi_273_gun"))
                        prof.est_passengers_9m = _safe_int(slug_row.get("tahmini_yolcu_273_gun"))
                        prof.est_km_9m = round(
                            _safe_float(slug_row.get("tahmini_sefer_km_273_gun")), 2
                        )
                        prof.est_minutes_9m = round(
                            _safe_float(slug_row.get("tahmini_dakika_273_gun")), 2
                        )
                        f9 = _safe_float(slug_row.get("9_aylik_yakit_miktari"), -1.0)
                        if f9 > 0:
                            prof.nine_month_fuel_volume = round(f9, 2)
                        prof.zero_min_trips = _safe_int(slug_row.get("0_dakika_sefer"))
                        prof.zero_km_trips = _safe_int(slug_row.get("0_km_sefer"))
                        prof.empty_driver_trips = _safe_int(slug_row.get("soforu_bos_sefer"))

        elif kind == "OPS_VEHICLE_ROUTES":
            if not dry_run:
                await self._session.execute(delete(VehicleRouteSummary))
            for raw in bundle.records:
                if _is_summary_footer_row(raw):
                    continue
                slug_row = {
                    _clean_slug(str(k)): v for k, v in raw.items() if v == v and v is not None
                }
                plate = normalize_plate(slug_row.get("plaka"))
                route_id = str(slug_row.get("hat_id") or "").strip()
                if not plate or not route_id:
                    continue
                veh = all_vehicles.get(plate)
                if veh is None:
                    if dry_run:
                        inserted += 1
                        continue
                    f_enum = _parse_fuel_enum(slug_row.get("yakit"))
                    veh = Vehicle(
                        plate_number=plate,
                        brand="Karsan" if f_enum == FuelType.CNG else "Mercedes-Benz",
                        model="Standart",
                        fuel_type=f_enum.value,
                        current_garage="Merkez Garaj",
                    )
                    self._session.add(veh)
                    await self._session.flush()
                    all_vehicles[plate] = veh
                inserted += 1
                if not dry_run:
                    self._session.add(
                        VehicleRouteSummary(
                            vehicle_id=veh.id,
                            plate_number=plate,
                            route_no=str(slug_row.get("hat_no") or ""),
                            route_id=route_id,
                            route_length_km=_safe_float(slug_row.get("hat_uzunlugu_km"), 0.0)
                            or None,
                            trips_12d=_safe_int(slug_row.get("sefer_12_gun")),
                            passengers_12d=_safe_int(slug_row.get("yolcu_12_gun")),
                            trip_km_12d=round(_safe_float(slug_row.get("sefer_km_12_gun")), 2),
                            est_passengers_9m=_safe_int(slug_row.get("tahmini_yolcu_273_gun")),
                            est_km_9m=round(_safe_float(slug_row.get("tahmini_km_273_gun")), 2),
                            distinct_drivers_12d=_safe_int(slug_row.get("farkli_sofor_12_gun")),
                            zero_km_trips=_safe_int(slug_row.get("0_km_sefer")),
                            data_note=str(slug_row.get("veri_notu") or ""),
                        )
                    )

        elif kind == "OPS_DRIVER_USAGE":
            if not dry_run:
                await self._session.execute(delete(VehicleDriverSummary))
            for raw in bundle.records:
                if _is_summary_footer_row(raw):
                    continue
                slug_row = {
                    _clean_slug(str(k)): v for k, v in raw.items() if v == v and v is not None
                }
                plate = normalize_plate(slug_row.get("plaka"))
                drv = str(slug_row.get("sofor_adi_soyadi") or "").strip()
                if not plate or not drv:
                    continue
                veh = all_vehicles.get(plate)
                if veh is None:
                    if dry_run:
                        inserted += 1
                        continue
                    f_enum = _parse_fuel_enum(slug_row.get("yakit"))
                    veh = Vehicle(
                        plate_number=plate,
                        brand="Karsan" if f_enum == FuelType.CNG else "Mercedes-Benz",
                        model="Standart",
                        fuel_type=f_enum.value,
                        current_garage="Merkez Garaj",
                    )
                    self._session.add(veh)
                    await self._session.flush()
                    all_vehicles[plate] = veh
                inserted += 1
                if not dry_run:
                    f_seen = slug_row.get("ilk_gozlem_tarihi")
                    l_seen = slug_row.get("son_gozlem_tarihi")
                    self._session.add(
                        VehicleDriverSummary(
                            vehicle_id=veh.id,
                            plate_number=plate,
                            driver_code=drv,
                            routes_csv=str(slug_row.get("gorev_yaptigi_hat_id_ler") or ""),
                            trips_12d=_safe_int(slug_row.get("sefer_12_gun")),
                            passengers_12d=_safe_int(slug_row.get("yolcu_12_gun")),
                            trip_km_12d=round(_safe_float(slug_row.get("sefer_km_12_gun")), 2),
                            active_days=_safe_int(slug_row.get("aktif_gun")),
                            first_seen=f_seen.strftime("%Y-%m-%d")
                            if isinstance(f_seen, (date, datetime))
                            else str(f_seen or "")[:10],
                            last_seen=l_seen.strftime("%Y-%m-%d")
                            if isinstance(l_seen, (date, datetime))
                            else str(l_seen or "")[:10],
                        )
                    )

        elapsed = round((time.perf_counter() - t0) * 1000.0, 2)
        if not dry_run:
            await self._create_audit_batch(
                f"{bundle.sheet_name}",
                SourceFileType.OPERATIONS_TELEMETRY,
                bundle.row_count,
                inserted + updated,
                0,
                unchanged,
                elapsed,
            )
            await self._session.commit()

        op_inactive = max(0, bundle.row_count - inserted - updated - unchanged)
        return SmartImportReportDTO(
            file_name=bundle.sheet_name,
            source_type=SourceFileType.OPERATIONS_TELEMETRY,
            dry_run=dry_run,
            total_rows_in_file=bundle.row_count,
            in_file_duplicates_collapsed=0,
            inserted_count=inserted,
            updated_count=updated,
            unchanged_skipped_count=unchanged,
            quarantined_count=0,
            duration_ms=elapsed,
            samples=samples,
            inactive_empty_count=op_inactive,
            row_accounting_balanced=(
                bundle.row_count == inserted + updated + unchanged + op_inactive
            ),
        )

    async def _sync_fleet_summary(
        self,
        file_name: str,
        raw_rows: list[dict[str, Any]],
        dry_run: bool,
        t0: float,
        default_fuel_hint: str | None = None,
        default_period_hint: str | None = None,
    ) -> SmartImportReportDTO:
        valid_rows, quarantined = validate_fleet_summary_rows(
            raw_rows,
            default_fuel_hint=default_fuel_hint,
            default_period_hint=default_period_hint,
        )
        specs, _ = reconcile_fleet_summary(valid_rows)
        in_file_dups = max(0, len(valid_rows) - len(specs))

        existing_vehicles = {
            v.plate_number: v
            for v in (await self._session.execute(select(Vehicle))).scalars().all()
        }

        inserted = 0
        updated = 0
        unchanged = 0
        samples: list[DiffChangeSample] = []

        for s in specs:
            curr = existing_vehicles.get(s.plate_number)
            if curr is None:
                inserted += 1
                if len(samples) < 8:
                    samples.append(
                        DiffChangeSample(
                            action="INSERT",
                            key_label=s.plate_number,
                            summary_tr=f"Yeni araç eklenecek ({s.brand} · {s.current_garage})",
                        )
                    )
                if not dry_run:
                    new_v = Vehicle(
                        plate_number=s.plate_number,
                        brand=s.brand,
                        model=s.model,
                        fuel_type=s.fuel_type.value,
                        body_type=s.body_type,
                        manufacture_year=s.manufacture_year,
                        current_garage=s.current_garage,
                        passenger_capacity=s.passenger_capacity,
                        tank_capacity=s.tank_capacity,
                    )
                    self._session.add(new_v)
                    await self._session.flush()
                    existing_vehicles[s.plate_number] = new_v
            else:
                changes: list[str] = []
                if s.current_garage != "Merkez Garaj" and curr.current_garage != s.current_garage:
                    changes.append(f"Garaj: {curr.current_garage} → {s.current_garage}")
                if s.brand != "Bilinmiyor" and curr.brand != s.brand:
                    changes.append(f"Marka: {curr.brand} → {s.brand}")
                if s.manufacture_year is not None and curr.manufacture_year != s.manufacture_year:
                    changes.append(f"Model Yılı: {curr.manufacture_year} → {s.manufacture_year}")
                if (
                    s.passenger_capacity is not None
                    and curr.passenger_capacity != s.passenger_capacity
                ):
                    changes.append(f"Kapasite: {curr.passenger_capacity} → {s.passenger_capacity}")

                if not changes:
                    unchanged += 1
                else:
                    updated += 1
                    if len(samples) < 8:
                        samples.append(
                            DiffChangeSample(
                                action="UPDATE",
                                key_label=s.plate_number,
                                summary_tr=", ".join(changes),
                            )
                        )
                    if not dry_run:
                        if s.current_garage != "Merkez Garaj":
                            curr.current_garage = s.current_garage
                        if s.brand != "Bilinmiyor":
                            curr.brand = s.brand
                        if s.model != "Standart":
                            curr.model = s.model
                        if s.manufacture_year is not None:
                            curr.manufacture_year = s.manufacture_year
                        if s.passenger_capacity is not None:
                            curr.passenger_capacity = s.passenger_capacity

        if not dry_run:
            await self._upsert_operational_meta_from_summary(raw_rows, existing_vehicles)

        for q in quarantined[:4]:
            samples.append(
                DiffChangeSample(
                    action="QUARANTINE",
                    key_label=q.plate_hint or f"Satır #{q.row_index}",
                    summary_tr=q.error_message_tr,
                )
            )

        elapsed = round((time.perf_counter() - t0) * 1000.0, 2)
        if not dry_run:
            batch_id = await self._create_audit_batch(
                file_name,
                SourceFileType.FLEET_SUMMARY,
                len(raw_rows),
                inserted + updated,
                len(quarantined),
                unchanged + in_file_dups,
                elapsed,
            )
            await self._persist_quarantine(batch_id, SourceFileType.FLEET_SUMMARY, quarantined)
            await self._session.commit()

        sum_inactive = max(0, len(raw_rows) - len(valid_rows) - len(quarantined))
        sum_q_counts = dict(Counter(q.error_code for q in quarantined))
        return SmartImportReportDTO(
            file_name=file_name,
            source_type=SourceFileType.FLEET_SUMMARY,
            dry_run=dry_run,
            total_rows_in_file=len(raw_rows),
            in_file_duplicates_collapsed=in_file_dups,
            inserted_count=inserted,
            updated_count=updated,
            unchanged_skipped_count=unchanged,
            quarantined_count=len(quarantined),
            duration_ms=elapsed,
            samples=samples,
            inactive_empty_count=sum_inactive,
            rejected_quarantine_count=len(quarantined),
            isolated_warning_count=0,
            row_accounting_balanced=(
                len(raw_rows)
                == inserted + updated + unchanged + in_file_dups + sum_inactive + len(quarantined)
            ),
            quarantine_breakdown=sum_q_counts,
        )

    async def _sync_cng(
        self,
        file_name: str,
        raw_rows: list[dict[str, Any]],
        dry_run: bool,
        t0: float,
    ) -> SmartImportReportDTO:
        valid_rows, quarantined, inactive_empty_count = validate_cng_rows_detailed(
            raw_rows, self._settings
        )

        dedup_map: dict[tuple[str, date, str], tuple[int, CngRawRowSchema, dict[str, Any]]] = {}
        for idx, schema, extra in valid_rows:
            nat_key = (schema.plate_number, schema.refuel_date, schema.refuel_time_str or "")
            dedup_map[nat_key] = (idx, schema, extra)
        in_file_dups = len(valid_rows) - len(dedup_map)

        all_vehicles = {
            v.plate_number: v
            for v in (await self._session.execute(select(Vehicle))).scalars().all()
        }

        clean_items: list[tuple[int, CngRawRowSchema, dict[str, Any]]] = []
        for idx, schema, extra in dedup_map.values():
            existing_v = all_vehicles.get(schema.plate_number)
            if existing_v is not None and existing_v.fuel_type != FuelType.CNG.value:
                quarantined.append(
                    QuarantineEntry(
                        row_index=idx,
                        plate_hint=schema.plate_number,
                        raw_row={
                            "plate_number": schema.plate_number,
                            "volume_m3": schema.volume_m3,
                        },
                        error_code="FUEL_TYPE_MISMATCH",
                        severity=QuarantineSeverity.REJECTED,
                        error_message_tr=(
                            f"{schema.plate_number} plakalı araç Motorin envanterinde kayıtlı; CNG aktarımı reddedildi."
                        ),
                    )
                )
            else:
                clean_items.append((idx, schema, extra))

        target_plates = {s.plate_number for _, s, _ in clean_items}
        existing_cng_ids = [all_vehicles[p].id for p in target_plates if p in all_vehicles]
        existing_tx_map: dict[tuple[str, date, str], CngTransaction] = {}
        inv_vid = {v.id: p for p, v in all_vehicles.items()}
        if existing_cng_ids:
            for i in range(0, len(existing_cng_ids), 800):
                sub_ids = existing_cng_ids[i : i + 800]
                rows = (
                    (
                        await self._session.execute(
                            select(CngTransaction).where(CngTransaction.vehicle_id.in_(sub_ids))
                        )
                    )
                    .scalars()
                    .all()
                )
                for tx in rows:
                    plate = inv_vid[tx.vehicle_id]
                    existing_tx_map[(plate, tx.refuel_date, tx.refuel_time_str or "")] = tx

        inserted = 0
        updated = 0
        unchanged = 0
        samples: list[DiffChangeSample] = []
        affected_plates: set[str] = set()

        batch_id = 0
        if not dry_run:
            batch_id = await self._create_audit_batch(
                file_name, SourceFileType.CNG_TRANSACTIONS, len(raw_rows), 0, 0, 0, 0.0
            )
            first_by_plate: dict[str, CngRawRowSchema] = {}
            for _, s, _ in clean_items:
                if s.plate_number not in first_by_plate:
                    first_by_plate[s.plate_number] = s

            for plate, first_s in first_by_plate.items():
                if plate not in all_vehicles:
                    new_v = Vehicle(
                        plate_number=plate,
                        brand=first_s.brand or "Karsan",
                        model=first_s.model or "Atak CNG",
                        fuel_type=FuelType.CNG.value,
                        body_type="Standart",
                        manufacture_year=first_s.manufacture_year,
                        current_garage=first_s.garage_name,
                    )
                    self._session.add(new_v)
                    await self._session.flush()
                    all_vehicles[plate] = new_v
                else:
                    curr_v = all_vehicles[plate]
                    if first_s.garage_name and first_s.garage_name != "Merkez Garaj":
                        curr_v.current_garage = first_s.garage_name
                    if first_s.manufacture_year and curr_v.manufacture_year is None:
                        curr_v.manufacture_year = first_s.manufacture_year

        for _idx, schema, extra in clean_items:
            key = (schema.plate_number, schema.refuel_date, schema.refuel_time_str or "")
            existing_tx = existing_tx_map.get(key)

            if existing_tx is None:
                inserted += 1
                affected_plates.add(schema.plate_number)
                if len(samples) < 8:
                    km_lbl = (
                        f"{schema.odometer_km:.0f} km"
                        if schema.odometer_km is not None
                        else "KM boş (birikimli)"
                    )
                    samples.append(
                        DiffChangeSample(
                            action="INSERT",
                            key_label=f"{schema.plate_number} ({schema.refuel_date.isoformat()})",
                            summary_tr=f"Yeni ikmal: {schema.volume_m3} m³ · Sayaç: {km_lbl}",
                        )
                    )
                if not dry_run:
                    self._session.add(
                        CngTransaction(
                            batch_id=batch_id,
                            vehicle_id=all_vehicles[schema.plate_number].id,
                            row_fingerprint=compute_cng_fingerprint(schema) + f":{time.time_ns()}",
                            refuel_date=schema.refuel_date,
                            refuel_time_str=schema.refuel_time_str,
                            garage_name=schema.garage_name,
                            volume_m3=schema.volume_m3,
                            odometer_km=(
                                schema.odometer_km if schema.odometer_km is not None else 0.0
                            ),
                            odometer_status=(
                                OdometerStatus.MISSING_ODOMETER.value
                                if schema.odometer_km is None
                                else OdometerStatus.INITIAL.value
                            ),
                            unit_price_tl=schema.unit_price_tl,
                            route_code=schema.route_code,
                            extra_attrs_json=self._json_safe(extra),
                        )
                    )
            else:
                new_km_val = schema.odometer_km if schema.odometer_km is not None else 0.0
                old_km_val = existing_tx.odometer_km if existing_tx.odometer_km is not None else 0.0
                vol_diff = abs(existing_tx.volume_m3 - schema.volume_m3) > 1e-3
                km_diff = abs(old_km_val - new_km_val) > 1e-2
                gar_diff = existing_tx.garage_name != schema.garage_name

                if not (vol_diff or km_diff or gar_diff):
                    unchanged += 1
                else:
                    updated += 1
                    affected_plates.add(schema.plate_number)
                    diff_parts: list[str] = []
                    if vol_diff:
                        diff_parts.append(f"m³: {existing_tx.volume_m3} → {schema.volume_m3}")
                    if km_diff:
                        diff_parts.append(f"Sayaç: {old_km_val:.0f} → {new_km_val:.0f} km")
                    if gar_diff:
                        diff_parts.append(
                            f"Garaj: {existing_tx.garage_name} → {schema.garage_name}"
                        )

                    if len(samples) < 8:
                        samples.append(
                            DiffChangeSample(
                                action="UPDATE",
                                key_label=f"{schema.plate_number} ({schema.refuel_date.isoformat()})",
                                summary_tr="Güncellendi: " + ", ".join(diff_parts),
                            )
                        )
                    if not dry_run:
                        existing_tx.volume_m3 = schema.volume_m3
                        existing_tx.odometer_km = new_km_val
                        existing_tx.garage_name = schema.garage_name
                        existing_tx.unit_price_tl = schema.unit_price_tl
                        existing_tx.route_code = schema.route_code
                        existing_tx.extra_attrs_json = self._json_safe(extra)

        mono_warnings: list[QuarantineEntry] = []
        if not dry_run and affected_plates:
            await self._session.flush()
            aff_vids = [all_vehicles[p].id for p in affected_plates]
            all_aff_txs: list[CngTransaction] = []
            for i in range(0, len(aff_vids), 800):
                sub_v = aff_vids[i : i + 800]
                part = (
                    (
                        await self._session.execute(
                            select(CngTransaction)
                            .where(CngTransaction.vehicle_id.in_(sub_v))
                            .order_by(
                                CngTransaction.vehicle_id.asc(),
                                CngTransaction.refuel_date.asc(),
                                CngTransaction.id.asc(),
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                all_aff_txs.extend(part)

            inv_aff = {all_vehicles[p].id: p for p in affected_plates}
            synth_input: list[tuple[int, CngRawRowSchema, dict[str, Any]]] = []
            tx_by_synth_idx: dict[int, CngTransaction] = {}
            for s_idx, tx in enumerate(all_aff_txs, start=1):
                tx_by_synth_idx[s_idx] = tx
                synth_input.append(
                    (
                        s_idx,
                        CngRawRowSchema(
                            plate_number=inv_aff[tx.vehicle_id],
                            refuel_date=tx.refuel_date,
                            refuel_time_str=tx.refuel_time_str,
                            garage_name=tx.garage_name,
                            volume_m3=tx.volume_m3,
                            odometer_km=(None if tx.odometer_km <= 0.0 else tx.odometer_km),
                        ),
                        tx.extra_attrs_json,
                    )
                )

            recomputed, mono_warnings = apply_odometer_monotonicity_filter(
                synth_input,
                max_daily_km_limit=self._settings.max_daily_km_limit,
            )
            for item in recomputed:
                target_tx = tx_by_synth_idx[item.row_index]
                target_tx.prev_valid_odometer_km = item.prev_valid_odometer_km
                target_tx.delta_km = item.delta_km
                target_tx.consumption_m3_per_100km = item.consumption_m3_per_100km
                target_tx.odometer_status = item.odometer_status.value
                target_tx.median_imputed_km = item.median_imputed_km
                target_tx.row_fingerprint = (
                    compute_cng_fingerprint(item.schema) + f":id{target_tx.id}"
                )

        all_quar = quarantined + mono_warnings
        for q in all_quar[:4]:
            if len(samples) < 10:
                samples.append(
                    DiffChangeSample(
                        action="QUARANTINE",
                        key_label=q.plate_hint or f"Satır #{q.row_index}",
                        summary_tr=q.error_message_tr,
                    )
                )

        elapsed = round((time.perf_counter() - t0) * 1000.0, 2)
        if not dry_run:
            batch_obj = await self._session.get(IngestionBatch, batch_id)
            if batch_obj is not None:
                batch_obj.valid_rows = inserted + updated
                batch_obj.quarantined_rows = len(all_quar)
                batch_obj.duplicate_rows_skipped = unchanged + in_file_dups + inactive_empty_count
                batch_obj.duration_ms = elapsed
            await self._persist_quarantine(batch_id, SourceFileType.CNG_TRANSACTIONS, all_quar)
            await self._session.commit()

        cng_missing_odo = sum(1 for _, s, _ in clean_items if s.odometer_km is None)
        cng_rejected = sum(1 for q in all_quar if q.severity == QuarantineSeverity.REJECTED)
        cng_isolated = sum(1 for q in all_quar if q.severity == QuarantineSeverity.ISOLATED_WARNING)
        cng_q_counts = dict(Counter(q.error_code for q in all_quar))
        cng_balanced = (
            len(raw_rows)
            == inserted + updated + unchanged + in_file_dups + inactive_empty_count + cng_rejected
        )

        return SmartImportReportDTO(
            file_name=file_name,
            source_type=SourceFileType.CNG_TRANSACTIONS,
            dry_run=dry_run,
            total_rows_in_file=len(raw_rows),
            in_file_duplicates_collapsed=in_file_dups,
            inserted_count=inserted,
            updated_count=updated,
            unchanged_skipped_count=unchanged,
            quarantined_count=len(all_quar),
            duration_ms=elapsed,
            samples=samples,
            inactive_empty_count=inactive_empty_count,
            missing_odometer_preserved_count=cng_missing_odo,
            rejected_quarantine_count=cng_rejected,
            isolated_warning_count=cng_isolated,
            row_accounting_balanced=cng_balanced,
            quarantine_breakdown=cng_q_counts,
        )

    async def _sync_diesel(
        self,
        file_name: str,
        raw_rows: list[dict[str, Any]],
        dry_run: bool,
        t0: float,
    ) -> SmartImportReportDTO:
        valid_rows, quarantined, inactive_empty_count = validate_diesel_rows_detailed(
            raw_rows, self._settings
        )

        dedup_map: dict[tuple[str, str], tuple[int, DieselRawRowSchema, dict[str, Any]]] = {}
        for idx, schema, extra in valid_rows:
            nat_key = (schema.plate_number, schema.refuel_timestamp.isoformat())
            dedup_map[nat_key] = (idx, schema, extra)
        in_file_dups = len(valid_rows) - len(dedup_map)

        all_vehicles = {
            v.plate_number: v
            for v in (await self._session.execute(select(Vehicle))).scalars().all()
        }

        clean_items: list[tuple[int, DieselRawRowSchema, dict[str, Any]]] = []
        for idx, schema, extra in dedup_map.values():
            existing_v = all_vehicles.get(schema.plate_number)
            if existing_v is not None and existing_v.fuel_type != FuelType.DIESEL.value:
                quarantined.append(
                    QuarantineEntry(
                        row_index=idx,
                        plate_hint=schema.plate_number,
                        raw_row={
                            "plate_number": schema.plate_number,
                            "volume_liters": schema.volume_liters,
                        },
                        error_code="FUEL_TYPE_MISMATCH",
                        severity=QuarantineSeverity.REJECTED,
                        error_message_tr=(
                            f"{schema.plate_number} plakalı araç CNG envanterinde kayıtlı; Motorin aktarımı reddedildi."
                        ),
                    )
                )
            else:
                clean_items.append((idx, schema, extra))

        target_plates = {s.plate_number for _, s, _ in clean_items}
        existing_dsl_ids = [all_vehicles[p].id for p in target_plates if p in all_vehicles]
        existing_tx_map: dict[tuple[str, str], DieselTransaction] = {}
        inv_vid = {v.id: p for p, v in all_vehicles.items()}
        if existing_dsl_ids:
            for i in range(0, len(existing_dsl_ids), 800):
                sub_ids = existing_dsl_ids[i : i + 800]
                rows = (
                    (
                        await self._session.execute(
                            select(DieselTransaction).where(
                                DieselTransaction.vehicle_id.in_(sub_ids)
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                for tx in rows:
                    plate = inv_vid[tx.vehicle_id]
                    ts_iso = (
                        tx.refuel_timestamp.isoformat()
                        if tx.refuel_timestamp.tzinfo
                        else tx.refuel_timestamp.replace(tzinfo=UTC).isoformat()
                    )
                    existing_tx_map[(plate, ts_iso)] = tx

        inserted = 0
        updated = 0
        unchanged = 0
        samples: list[DiffChangeSample] = []
        affected_plates: set[str] = set()

        batch_id = 0
        if not dry_run:
            batch_id = await self._create_audit_batch(
                file_name, SourceFileType.DIESEL_TRANSACTIONS, len(raw_rows), 0, 0, 0, 0.0
            )
            first_by_plate: dict[str, DieselRawRowSchema] = {}
            for _, s, _ in clean_items:
                if s.plate_number not in first_by_plate:
                    first_by_plate[s.plate_number] = s

            for plate, first_s in first_by_plate.items():
                if plate not in all_vehicles:
                    new_v = Vehicle(
                        plate_number=plate,
                        brand=first_s.brand or "Mercedes-Benz",
                        model=first_s.model or "Conecto Körüklü",
                        fuel_type=FuelType.DIESEL.value,
                        body_type="Körüklü",
                        manufacture_year=first_s.manufacture_year,
                        current_garage=first_s.garage_name or "Merkez Garaj",
                    )
                    self._session.add(new_v)
                    await self._session.flush()
                    all_vehicles[plate] = new_v
                else:
                    curr_v = all_vehicles[plate]
                    if first_s.garage_name:
                        curr_v.current_garage = first_s.garage_name
                    if first_s.manufacture_year and curr_v.manufacture_year is None:
                        curr_v.manufacture_year = first_s.manufacture_year

        n_start = self._settings.diesel_night_start_hour
        n_end = self._settings.diesel_night_end_hour

        for _idx, schema, extra in clean_items:
            ts_iso = schema.refuel_timestamp.isoformat()
            key = (schema.plate_number, ts_iso)
            existing_tx = existing_tx_map.get(key)

            if existing_tx is None:
                inserted += 1
                affected_plates.add(schema.plate_number)
                if len(samples) < 8:
                    samples.append(
                        DiffChangeSample(
                            action="INSERT",
                            key_label=f"{schema.plate_number} ({schema.refuel_timestamp.strftime('%d.%m.%Y %H:%M')})",
                            summary_tr=f"Yeni dolum: {schema.volume_liters} L · {schema.station_name}",
                        )
                    )
                if not dry_run:
                    hr = schema.refuel_timestamp.hour
                    has_clock = not bool(extra.get("missing_clock_time"))
                    self._session.add(
                        DieselTransaction(
                            batch_id=batch_id,
                            vehicle_id=all_vehicles[schema.plate_number].id,
                            row_fingerprint=compute_diesel_fingerprint(schema)
                            + f":{time.time_ns()}",
                            refuel_timestamp=schema.refuel_timestamp,
                            station_name=schema.station_name,
                            volume_liters=schema.volume_liters,
                            hour_of_day=hr,
                            is_night_refuel=(has_clock and (n_start <= hr < n_end)),
                            odometer_km=schema.odometer_km,
                            unit_price_tl=schema.unit_price_tl,
                            route_code=schema.route_code,
                            extra_attrs_json=self._json_safe(extra),
                        )
                    )
            else:
                vol_diff = abs(existing_tx.volume_liters - schema.volume_liters) > 1e-3
                st_diff = existing_tx.station_name != schema.station_name

                if not (vol_diff or st_diff):
                    unchanged += 1
                else:
                    updated += 1
                    affected_plates.add(schema.plate_number)
                    diff_parts = []
                    if vol_diff:
                        diff_parts.append(
                            f"Litre: {existing_tx.volume_liters} → {schema.volume_liters} L"
                        )
                    if st_diff:
                        diff_parts.append(
                            f"İstasyon: {existing_tx.station_name} → {schema.station_name}"
                        )
                    if len(samples) < 8:
                        samples.append(
                            DiffChangeSample(
                                action="UPDATE",
                                key_label=f"{schema.plate_number} ({schema.refuel_timestamp.strftime('%d.%m.%Y %H:%M')})",
                                summary_tr="Güncellendi: " + ", ".join(diff_parts),
                            )
                        )
                    if not dry_run:
                        existing_tx.volume_liters = schema.volume_liters
                        existing_tx.station_name = schema.station_name
                        existing_tx.odometer_km = schema.odometer_km
                        existing_tx.unit_price_tl = schema.unit_price_tl
                        existing_tx.route_code = schema.route_code
                        existing_tx.extra_attrs_json = self._json_safe(extra)

        if not dry_run and affected_plates:
            await self._session.flush()
            aff_vids = [all_vehicles[p].id for p in affected_plates]
            all_aff_txs: list[DieselTransaction] = []
            for i in range(0, len(aff_vids), 800):
                sub_v = aff_vids[i : i + 800]
                part = (
                    (
                        await self._session.execute(
                            select(DieselTransaction)
                            .where(DieselTransaction.vehicle_id.in_(sub_v))
                            .order_by(
                                DieselTransaction.vehicle_id.asc(),
                                DieselTransaction.refuel_timestamp.asc(),
                                DieselTransaction.id.asc(),
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                all_aff_txs.extend(part)

            last_by_vid: dict[int, datetime] = {}
            for tx in all_aff_txs:
                prev_dt = last_by_vid.get(tx.vehicle_id)
                if prev_dt is None:
                    tx.prev_refuel_timestamp = None
                    tx.delta_hours = None
                else:
                    t_c = (
                        tx.refuel_timestamp
                        if tx.refuel_timestamp.tzinfo
                        else tx.refuel_timestamp.replace(tzinfo=UTC)
                    )
                    t_p = prev_dt if prev_dt.tzinfo else prev_dt.replace(tzinfo=UTC)
                    tx.prev_refuel_timestamp = prev_dt
                    tx.delta_hours = round((t_c - t_p).total_seconds() / 3600.0, 3)
                last_by_vid[tx.vehicle_id] = tx.refuel_timestamp

        for q in quarantined[:4]:
            if len(samples) < 10:
                samples.append(
                    DiffChangeSample(
                        action="QUARANTINE",
                        key_label=q.plate_hint or f"Satır #{q.row_index}",
                        summary_tr=q.error_message_tr,
                    )
                )

        elapsed = round((time.perf_counter() - t0) * 1000.0, 2)
        if not dry_run:
            batch_obj = await self._session.get(IngestionBatch, batch_id)
            if batch_obj is not None:
                batch_obj.valid_rows = inserted + updated
                batch_obj.quarantined_rows = len(quarantined)
                batch_obj.duplicate_rows_skipped = unchanged + in_file_dups + inactive_empty_count
                batch_obj.duration_ms = elapsed
            await self._persist_quarantine(
                batch_id, SourceFileType.DIESEL_TRANSACTIONS, quarantined
            )
            await self._session.commit()

        dsl_rejected = sum(1 for q in quarantined if q.severity == QuarantineSeverity.REJECTED)
        dsl_isolated = sum(
            1 for q in quarantined if q.severity == QuarantineSeverity.ISOLATED_WARNING
        )
        dsl_q_counts = dict(Counter(q.error_code for q in quarantined))
        dsl_balanced = (
            len(raw_rows)
            == inserted + updated + unchanged + in_file_dups + inactive_empty_count + dsl_rejected
        )

        return SmartImportReportDTO(
            file_name=file_name,
            source_type=SourceFileType.DIESEL_TRANSACTIONS,
            dry_run=dry_run,
            total_rows_in_file=len(raw_rows),
            in_file_duplicates_collapsed=in_file_dups,
            inserted_count=inserted,
            updated_count=updated,
            unchanged_skipped_count=unchanged,
            quarantined_count=len(quarantined),
            duration_ms=elapsed,
            samples=samples,
            inactive_empty_count=inactive_empty_count,
            missing_odometer_preserved_count=0,
            rejected_quarantine_count=dsl_rejected,
            isolated_warning_count=dsl_isolated,
            row_accounting_balanced=dsl_balanced,
            quarantine_breakdown=dsl_q_counts,
        )

    @staticmethod
    def _json_safe(extra: dict[str, Any]) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for k, v in extra.items():
            if isinstance(v, (date, datetime)):
                out[k] = v.isoformat()
            else:
                out[k] = v
        return out
