from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from fuel_analytics.analytics.cng.engine import CngAnomalyEngine
from fuel_analytics.analytics.common.benford import BenfordAnalysisResult, evaluate_benford_law
from fuel_analytics.analytics.diesel.engine import DieselAnomalyEngine
from fuel_analytics.core.config import Settings, get_settings
from fuel_analytics.core.logging import get_logger
from fuel_analytics.db.models import (
    AnomalyDetection,
    CngTransaction,
    DieselTransaction,
    ForensicBenfordReport,
    Vehicle,
)
from fuel_analytics.domain.enums import FuelType
from fuel_analytics.domain.protocols import AnomalyRecordDTO

logger = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class AnalysisRunSummaryDTO:
    """Tamamlanan analitik ve XAI çalıştırmasının özet metrikleri."""

    analysis_run_id: str
    cng_transactions_analyzed: int
    diesel_transactions_analyzed: int
    cng_anomalies_found: int
    diesel_anomalies_found: int
    benford_reports_generated: int
    benford_suspect_scopes: int
    duration_ms: float


class AnalyticsOrchestratorService:
    """
    CNG ve Motorin motorlarını birbirine karıştırmadan ayrı veri kümeleri üzerinde
    ve arka plan iş parçacığında (event loop'u dondurmadan) çalıştıran orkestratör.
    """

    def __init__(self, session: AsyncSession, settings: Settings | None = None) -> None:
        self._session = session
        self._settings = settings or get_settings()
        self._cng_engine = CngAnomalyEngine(self._settings)
        self._diesel_engine = DieselAnomalyEngine(self._settings)

    async def run_full_phase1_analysis(self) -> AnalysisRunSummaryDTO:
        t0 = time.perf_counter()
        run_id = f"run_{uuid.uuid4().hex[:12]}"

        cng_df = await self._load_cng_dataframe()
        diesel_df = await self._load_diesel_dataframe()

        # CPU-yoğun ML/SHAP ve istatistik hesaplarını event-loop dışında paralel çalıştır
        cng_task = asyncio.to_thread(self._run_cng_sync, cng_df)
        diesel_task = asyncio.to_thread(self._run_diesel_sync, diesel_df)
        (cng_anomalies, cng_benford), (diesel_anomalies, diesel_benfords) = await asyncio.gather(
            cng_task, diesel_task
        )

        # Önceki anomali ve Benford çıktılarını temizle (son güncel analiz görünümü)
        await self._session.execute(delete(AnomalyDetection))
        await self._session.execute(delete(ForensicBenfordReport))

        all_anomalies = cng_anomalies + diesel_anomalies
        await self._bulk_persist_anomalies(run_id, all_anomalies)

        all_benfords = ([cng_benford] if cng_benford is not None else []) + diesel_benfords
        await self._bulk_persist_benfords(run_id, all_benfords)

        await self._session.commit()
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        suspect_cnt = sum(1 for b in all_benfords if b.is_manipulated_suspect)
        logger.info(
            "phase1_analysis_completed",
            run_id=run_id,
            cng_anomalies=len(cng_anomalies),
            diesel_anomalies=len(diesel_anomalies),
            benford_suspects=suspect_cnt,
            duration_ms=elapsed_ms,
        )
        return AnalysisRunSummaryDTO(
            analysis_run_id=run_id,
            cng_transactions_analyzed=len(cng_df),
            diesel_transactions_analyzed=len(diesel_df),
            cng_anomalies_found=len(cng_anomalies),
            diesel_anomalies_found=len(diesel_anomalies),
            benford_reports_generated=len(all_benfords),
            benford_suspect_scopes=suspect_cnt,
            duration_ms=elapsed_ms,
        )

    def _run_cng_sync(
        self, cng_df: pd.DataFrame
    ) -> tuple[list[AnomalyRecordDTO], BenfordAnalysisResult | None]:
        if cng_df.empty:
            return [], None
        anomalies = self._cng_engine.analyze_dataframe(cng_df)
        vols = cng_df["volume_m3"].to_numpy(dtype=np.float64)
        benford = evaluate_benford_law(
            vols, fuel_type=FuelType.CNG, scope_type="FLEET", scope_name="Tüm CNG Filosu"
        )
        return anomalies, benford

    def _run_diesel_sync(
        self, diesel_df: pd.DataFrame
    ) -> tuple[list[AnomalyRecordDTO], list[BenfordAnalysisResult]]:
        if diesel_df.empty:
            return [], []
        anomalies = self._diesel_engine.analyze_dataframe(diesel_df)
        benfords = self._diesel_engine.run_benford_audits(diesel_df)
        return anomalies, benfords

    async def _load_cng_dataframe(self) -> pd.DataFrame:
        stmt = (
            select(
                CngTransaction.id,
                CngTransaction.vehicle_id,
                Vehicle.plate_number,
                Vehicle.fuel_type,
                Vehicle.body_type,
                Vehicle.model,
                Vehicle.tank_capacity,
                CngTransaction.refuel_date,
                CngTransaction.garage_name,
                CngTransaction.volume_m3,
                CngTransaction.odometer_km,
                CngTransaction.delta_km,
                CngTransaction.consumption_m3_per_100km,
                CngTransaction.odometer_status,
            )
            .join(Vehicle, Vehicle.id == CngTransaction.vehicle_id)
            .where(Vehicle.fuel_type == FuelType.CNG.value)
        )
        rows = (await self._session.execute(stmt)).mappings().all()
        return pd.DataFrame([dict(r) for r in rows]) if rows else pd.DataFrame()

    async def _load_diesel_dataframe(self) -> pd.DataFrame:
        stmt = (
            select(
                DieselTransaction.id,
                DieselTransaction.vehicle_id,
                Vehicle.plate_number,
                Vehicle.fuel_type,
                Vehicle.body_type,
                Vehicle.model,
                Vehicle.tank_capacity,
                DieselTransaction.refuel_timestamp,
                DieselTransaction.station_name,
                DieselTransaction.volume_liters,
                DieselTransaction.delta_hours,
                DieselTransaction.hour_of_day,
                DieselTransaction.is_night_refuel,
                DieselTransaction.odometer_km,
            )
            .join(Vehicle, Vehicle.id == DieselTransaction.vehicle_id)
            .where(Vehicle.fuel_type == FuelType.DIESEL.value)
        )
        rows = (await self._session.execute(stmt)).mappings().all()
        return pd.DataFrame([dict(r) for r in rows]) if rows else pd.DataFrame()

    async def _bulk_persist_anomalies(
        self, run_id: str, anomalies: list[AnomalyRecordDTO]
    ) -> None:
        if not anomalies:
            return
        payloads: list[dict[str, Any]] = [
            {
                "analysis_run_id": run_id,
                "engine_type": a.engine_type.value,
                "vehicle_id": a.vehicle_id,
                "plate_number": a.plate_number,
                "cng_tx_id": a.transaction_id if a.engine_type == FuelType.CNG else None,
                "diesel_tx_id": a.transaction_id if a.engine_type == FuelType.DIESEL else None,
                "triggered_rules_json": a.triggered_rules,
                "statistical_metric": a.statistical_metric,
                "ml_risk_score": a.ml_risk_score,
                "severity": a.severity.value,
                "shap_values_json": [
                    {
                        "feature_key": c.feature_key,
                        "feature_label_tr": c.feature_label_tr,
                        "feature_value": c.feature_value,
                        "shap_delta": c.shap_delta,
                    }
                    for c in a.shap_contributions
                ],
                "explanation_tr": a.explanation_tr,
                "estimated_excess_fuel": a.estimated_excess_fuel,
                "context_json": a.metadata,
            }
            for a in anomalies
        ]
        bs = self._settings.ingestion_batch_size
        for i in range(0, len(payloads), bs):
            await self._session.execute(insert(AnomalyDetection), payloads[i : i + bs])

    async def _bulk_persist_benfords(
        self, run_id: str, reports: list[BenfordAnalysisResult]
    ) -> None:
        if not reports:
            return
        payloads: list[dict[str, Any]] = [
            {
                "analysis_run_id": run_id,
                "fuel_type": r.fuel_type.value,
                "scope_type": r.scope_type,
                "scope_name": r.scope_name,
                "sample_size": r.sample_size,
                "observed_freq_json": r.observed_freq,
                "expected_freq_json": r.expected_freq,
                "observed_counts_json": r.observed_counts,
                "chi2_stat": r.chi2_stat,
                "p_value": r.p_value,
                "mad_value": r.mad_value,
                "conformity_status": r.conformity_status.value,
                "is_manipulated_suspect": r.is_manipulated_suspect,
                "report_tr": r.report_tr,
            }
            for r in reports
        ]
        await self._session.execute(insert(ForensicBenfordReport), payloads)
