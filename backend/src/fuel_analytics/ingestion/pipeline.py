from __future__ import annotations

import hashlib
import io
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

import pandas as pd
from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from fuel_analytics.core.config import Settings, get_settings
from fuel_analytics.core.exceptions import IngestionFileError
from fuel_analytics.core.logging import get_logger
from fuel_analytics.db.models import (
    CngTransaction,
    DieselTransaction,
    IngestionBatch,
    QuarantineRecord,
    Vehicle,
    VehicleReconciliationLog,
)
from fuel_analytics.domain.enums import FuelType, IngestionStatus, SourceFileType
from fuel_analytics.ingestion.monotonicity import apply_odometer_monotonicity_filter
from fuel_analytics.ingestion.quality_scorer import refresh_vehicle_quality_scores
from fuel_analytics.ingestion.reconciler import reconcile_fleet_summary
from fuel_analytics.ingestion.validators import (
    DieselRawRowSchema,
    QuarantineEntry,
    compute_cng_fingerprint,
    compute_diesel_fingerprint,
    validate_cng_rows,
    validate_diesel_rows,
    validate_fleet_summary_rows,
)

logger = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class IngestionResultDTO:
    """Veri alım işleminin detaylı denetim sonucu."""

    batch_id: int
    file_name: str
    source_type: SourceFileType
    status: IngestionStatus
    total_rows: int
    valid_rows: int
    quarantined_rows: int
    duplicate_rows_skipped: int
    duration_ms: float


def parse_tabular_bytes(file_name: str, content: bytes) -> list[dict[str, Any]]:
    """CSV veya Excel (.xlsx) bayt içeriğini hata toleranslı şekilde sözlük listesine çevirir."""
    if not content:
        raise IngestionFileError("Yüklenen dosya boş.", code="EMPTY_FILE")

    lower_name = file_name.lower()
    try:
        if lower_name.endswith(".xlsx") or lower_name.endswith(".xls"):
            df = pd.read_excel(io.BytesIO(content), engine="openpyxl")
        elif lower_name.endswith(".csv"):
            # UTF-8-SIG / UTF-8 / CP1254 (Türkçe Windows Excel CSV) otomatik algılama
            text_decoded: str | None = None
            for enc in ("utf-8-sig", "utf-8", "cp1254", "iso-8859-9"):
                try:
                    text_decoded = content.decode(enc)
                    break
                except UnicodeDecodeError:
                    continue
            if text_decoded is None:
                raise IngestionFileError("Dosya karakter kodlaması çözümlenemedi.", code="ENCODING_ERROR")
            # Noktalı virgül veya virgül ayırıcı tespiti
            first_line = text_decoded.splitlines()[0] if text_decoded.splitlines() else ""
            sep = ";" if first_line.count(";") > first_line.count(",") else ","
            df = pd.read_csv(io.StringIO(text_decoded), sep=sep)
        else:
            raise IngestionFileError(
                f"Desteklenmeyen dosya uzantısı: {file_name}. Yalnızca .csv ve .xlsx kabul edilir.",
                code="UNSUPPORTED_FORMAT",
            )
    except IngestionFileError:
        raise
    except Exception as exc:
        raise IngestionFileError(f"Dosya okunamadı: {exc}", code="CORRUPTED_FILE") from exc

    records: list[dict[str, Any]] = df.to_dict(orient="records")  # type: ignore[assignment]
    return records


class IngestionPipelineService:
    """
    Binlerce araç ve yüz binlerce satır için optimize edilmiş, idempotent,
    parçalı toplu yazım (chunked bulk insert) destekli veri alım servisi.
    """

    def __init__(self, session: AsyncSession, settings: Settings | None = None) -> None:
        self._session = session
        self._settings = settings or get_settings()

    async def ingest_bytes(
        self,
        file_name: str,
        content: bytes,
        source_type: SourceFileType,
    ) -> IngestionResultDTO:
        """Ham dosya baytlarını idempotent olarak doğrular ve veritabanına yazar."""
        file_hash = hashlib.sha256(source_type.value.encode() + b":" + content).hexdigest()
        existing = (
            await self._session.execute(
                select(IngestionBatch).where(IngestionBatch.file_sha256 == file_hash)
            )
        ).scalar_one_or_none()
        if existing is not None:
            return IngestionResultDTO(
                batch_id=existing.id,
                file_name=existing.file_name,
                source_type=source_type,
                status=IngestionStatus.DUPLICATE_SKIPPED,
                total_rows=existing.total_rows,
                valid_rows=existing.valid_rows,
                quarantined_rows=existing.quarantined_rows,
                duplicate_rows_skipped=existing.total_rows,
                duration_ms=0.0,
            )

        raw_rows = parse_tabular_bytes(file_name, content)
        return await self.ingest_records(
            file_name=file_name,
            raw_rows=raw_rows,
            source_type=source_type,
            explicit_sha256=file_hash,
        )

    async def ingest_records(
        self,
        file_name: str,
        raw_rows: list[dict[str, Any]],
        source_type: SourceFileType,
        explicit_sha256: str | None = None,
    ) -> IngestionResultDTO:
        """Yapılandırılmış ham satırları doğrular, karantinayı ayırır ve toplu kaydeder."""
        t0 = time.perf_counter()
        computed_hash = explicit_sha256 or hashlib.sha256(
            f"{source_type.value}:{file_name}:{len(raw_rows)}:{raw_rows[:3]!r}:{raw_rows[-3:]!r}".encode()
        ).hexdigest()

        existing = (
            await self._session.execute(
                select(IngestionBatch).where(IngestionBatch.file_sha256 == computed_hash)
            )
        ).scalar_one_or_none()
        if existing is not None:
            return IngestionResultDTO(
                batch_id=existing.id,
                file_name=existing.file_name,
                source_type=source_type,
                status=IngestionStatus.DUPLICATE_SKIPPED,
                total_rows=existing.total_rows,
                valid_rows=existing.valid_rows,
                quarantined_rows=existing.quarantined_rows,
                duplicate_rows_skipped=existing.total_rows,
                duration_ms=0.0,
            )

        batch = IngestionBatch(
            file_name=file_name,
            file_sha256=computed_hash,
            source_type=source_type.value,
            status=IngestionStatus.COMPLETED.value,
            total_rows=len(raw_rows),
        )
        self._session.add(batch)
        await self._session.flush()

        if source_type == SourceFileType.FLEET_SUMMARY:
            valid_cnt, quar_cnt, dup_cnt = await self._process_fleet_summary(batch.id, raw_rows)
        elif source_type == SourceFileType.CNG_TRANSACTIONS:
            valid_cnt, quar_cnt, dup_cnt = await self._process_cng_transactions(batch.id, raw_rows)
        elif source_type == SourceFileType.DIESEL_TRANSACTIONS:
            valid_cnt, quar_cnt, dup_cnt = await self._process_diesel_transactions(
                batch.id, raw_rows
            )
        else:
            raise IngestionFileError(f"Bilinmeyen kaynak tipi: {source_type}")

        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        batch.valid_rows = valid_cnt
        batch.quarantined_rows = quar_cnt
        batch.duplicate_rows_skipped = dup_cnt
        batch.duration_ms = elapsed_ms
        batch.status = (
            IngestionStatus.COMPLETED_WITH_WARNINGS.value
            if quar_cnt > 0
            else IngestionStatus.COMPLETED.value
        )
        await self._session.commit()
        await refresh_vehicle_quality_scores(self._session)

        logger.info(
            "ingestion_completed",
            batch_id=batch.id,
            source_type=source_type.value,
            total_rows=len(raw_rows),
            valid_rows=valid_cnt,
            quarantined_rows=quar_cnt,
            duration_ms=elapsed_ms,
        )
        return IngestionResultDTO(
            batch_id=batch.id,
            file_name=file_name,
            source_type=source_type,
            status=IngestionStatus(batch.status),
            total_rows=len(raw_rows),
            valid_rows=valid_cnt,
            quarantined_rows=quar_cnt,
            duplicate_rows_skipped=dup_cnt,
            duration_ms=elapsed_ms,
        )

    async def _ensure_vehicles_map(
        self, plates_with_fuel: dict[str, tuple[FuelType, str]]
    ) -> dict[str, int]:
        """Verilen plakaların veritabanında var olmasını sağlar ve {plaka: vehicle_id} döner."""
        if not plates_with_fuel:
            return {}

        plate_list = list(plates_with_fuel.keys())
        existing_map: dict[str, Vehicle] = {}
        chunk_sz = 900
        for i in range(0, len(plate_list), chunk_sz):
            sub = plate_list[i : i + chunk_sz]
            rows = (
                await self._session.execute(select(Vehicle).where(Vehicle.plate_number.in_(sub)))
            ).scalars().all()
            for v in rows:
                existing_map[v.plate_number] = v

        new_vehicles: list[dict[str, Any]] = []
        for plate, (fuel, garage) in plates_with_fuel.items():
            if plate in existing_map:
                existing_v = existing_map[plate]
                if existing_v.fuel_type != fuel.value:
                    # Yakıt tipi çakışması engellenir
                    continue
            else:
                is_cng = fuel == FuelType.CNG
                new_vehicles.append(
                    {
                        "plate_number": plate,
                        "brand": "Karsan" if is_cng else "Mercedes-Benz",
                        "model": "Atak CNG" if is_cng else "Conecto Körüklü",
                        "fuel_type": fuel.value,
                        "body_type": "Standart" if is_cng else "Körüklü",
                        "current_garage": garage,
                        "data_quality_score": 100.0,
                        "quality_metrics_json": {},
                    }
                )

        if new_vehicles:
            for i in range(0, len(new_vehicles), self._settings.ingestion_batch_size):
                await self._session.execute(
                    insert(Vehicle), new_vehicles[i : i + self._settings.ingestion_batch_size]
                )
            await self._session.flush()

        id_map: dict[str, int] = {}
        for i in range(0, len(plate_list), chunk_sz):
            sub = plate_list[i : i + chunk_sz]
            id_rows = (
                await self._session.execute(
                    select(Vehicle.plate_number, Vehicle.id, Vehicle.fuel_type).where(
                        Vehicle.plate_number.in_(sub)
                    )
                )
            ).all()
            for r in id_rows:
                expected_fuel = plates_with_fuel[r.plate_number][0].value
                if r.fuel_type == expected_fuel:
                    id_map[r.plate_number] = int(r.id)
        return id_map

    async def _bulk_save_quarantine(
        self, batch_id: int, source_type: SourceFileType, entries: list[QuarantineEntry]
    ) -> None:
        if not entries:
            return
        payloads = [
            {
                "batch_id": batch_id,
                "source_type": source_type.value,
                "row_index": e.row_index,
                "plate_hint": e.plate_hint,
                "raw_row_json": e.raw_row,
                "error_code": e.error_code,
                "severity": e.severity.value,
                "error_message_tr": e.error_message_tr,
            }
            for e in entries
        ]
        bs = self._settings.ingestion_batch_size
        for i in range(0, len(payloads), bs):
            await self._session.execute(insert(QuarantineRecord), payloads[i : i + bs])

    async def _process_fleet_summary(
        self, batch_id: int, raw_rows: list[dict[str, Any]]
    ) -> tuple[int, int, int]:
        valid_rows, quarantined = validate_fleet_summary_rows(raw_rows)
        specs, audit_items = reconcile_fleet_summary(valid_rows)

        plate_list = [s.plate_number for s in specs]
        existing_by_plate: dict[str, Vehicle] = {}
        for i in range(0, len(plate_list), 900):
            rows = (
                await self._session.execute(
                    select(Vehicle).where(Vehicle.plate_number.in_(plate_list[i : i + 900]))
                )
            ).scalars().all()
            for v in rows:
                existing_by_plate[v.plate_number] = v

        to_insert: list[dict[str, Any]] = []
        for s in specs:
            if s.plate_number in existing_by_plate:
                v = existing_by_plate[s.plate_number]
                v.brand = s.brand
                v.model = s.model
                v.body_type = s.body_type
                v.current_garage = s.current_garage
                if s.manufacture_year is not None:
                    v.manufacture_year = s.manufacture_year
                if s.passenger_capacity is not None:
                    v.passenger_capacity = s.passenger_capacity
                if s.tank_capacity is not None:
                    v.tank_capacity = s.tank_capacity
            else:
                to_insert.append(
                    {
                        "plate_number": s.plate_number,
                        "brand": s.brand,
                        "model": s.model,
                        "fuel_type": s.fuel_type.value,
                        "body_type": s.body_type,
                        "manufacture_year": s.manufacture_year,
                        "current_garage": s.current_garage,
                        "passenger_capacity": s.passenger_capacity,
                        "tank_capacity": s.tank_capacity,
                        "data_quality_score": 100.0,
                        "quality_metrics_json": {},
                    }
                )

        if to_insert:
            for i in range(0, len(to_insert), self._settings.ingestion_batch_size):
                await self._session.execute(
                    insert(Vehicle), to_insert[i : i + self._settings.ingestion_batch_size]
                )
        await self._session.flush()

        id_map: dict[str, int] = {}
        for i in range(0, len(plate_list), 900):
            res = (
                await self._session.execute(
                    select(Vehicle.plate_number, Vehicle.id).where(
                        Vehicle.plate_number.in_(plate_list[i : i + 900])
                    )
                )
            ).all()
            for r in res:
                id_map[str(r.plate_number)] = int(r.id)

        recon_payloads = [
            {
                "batch_id": batch_id,
                "vehicle_id": id_map[a.plate_number],
                "plate_number": a.plate_number,
                "garage_name": a.garage_name,
                "period_label": a.period_label,
                "active_hours": a.active_hours,
                "reported_avg_km": a.reported_avg_km,
                "avg_passengers": a.avg_passengers,
                "is_duplicate_plate": a.is_duplicate_plate,
                "resolution_action": a.resolution_action,
                "resolution_note_tr": a.resolution_note_tr,
            }
            for a in audit_items
            if a.plate_number in id_map
        ]
        if recon_payloads:
            for i in range(0, len(recon_payloads), self._settings.ingestion_batch_size):
                await self._session.execute(
                    insert(VehicleReconciliationLog),
                    recon_payloads[i : i + self._settings.ingestion_batch_size],
                )

        await self._bulk_save_quarantine(batch_id, SourceFileType.FLEET_SUMMARY, quarantined)
        dup_resolved = sum(1 for a in audit_items if a.is_duplicate_plate) - len(
            {a.plate_number for a in audit_items if a.is_duplicate_plate}
        )
        return len(specs), len(quarantined), max(0, dup_resolved)

    async def _process_cng_transactions(
        self, batch_id: int, raw_rows: list[dict[str, Any]]
    ) -> tuple[int, int, int]:
        valid_rows, quarantined = validate_cng_rows(raw_rows, self._settings)

        plates_map = {r.plate_number: (FuelType.CNG, r.garage_name) for _, r, _ in valid_rows}
        vehicle_ids = await self._ensure_vehicles_map(plates_map)

        # Yakıt tipi uyuşmazlığı olan plakaları karantinaya ayır
        filtered_valid = []
        for idx, r, extra in valid_rows:
            if r.plate_number not in vehicle_ids:
                quarantined.append(
                    QuarantineEntry(
                        row_index=idx,
                        plate_hint=r.plate_number,
                        raw_row={"plate_number": r.plate_number, "volume_m3": r.volume_m3},
                        error_code="FUEL_TYPE_MISMATCH",
                        severity=QuarantineEntry.__annotations__["severity"]
                        if False
                        else __import__(
                            "fuel_analytics.domain.enums", fromlist=["QuarantineSeverity"]
                        ).QuarantineSeverity.REJECTED,
                        error_message_tr=(
                            f"{r.plate_number} plakalı araç Motorin envanterinde kayıtlı; "
                            f"CNG motoruna alınması engellendi."
                        ),
                    )
                )
            else:
                filtered_valid.append((idx, r, extra))

        # Satır bazlı idempotency (fingerprint kontrolü)
        candidate_fps = [compute_cng_fingerprint(r) for _, r, _ in filtered_valid]
        existing_fps: set[str] = set()
        for i in range(0, len(candidate_fps), 900):
            sub = candidate_fps[i : i + 900]
            found = (
                await self._session.execute(
                    select(CngTransaction.row_fingerprint).where(
                        CngTransaction.row_fingerprint.in_(sub)
                    )
                )
            ).scalars().all()
            existing_fps.update(found)

        deduped_valid = []
        seen_in_batch: set[str] = set()
        dup_skipped = 0
        for item, fp in zip(filtered_valid, candidate_fps, strict=True):
            if fp in existing_fps or fp in seen_in_batch:
                dup_skipped += 1
                continue
            seen_in_batch.add(fp)
            deduped_valid.append(item)

        # Veritabanındaki mevcut son geçerli sayaç durumlarını çek
        prior_state: dict[str, tuple[float, date]] = {}
        if vehicle_ids:
            v_ids = list(vehicle_ids.values())
            inv_map = {vid: p for p, vid in vehicle_ids.items()}
            for i in range(0, len(v_ids), 900):
                sub_vids = v_ids[i : i + 900]
                stmt = (
                    select(
                        CngTransaction.vehicle_id,
                        CngTransaction.odometer_km,
                        CngTransaction.refuel_date,
                    )
                    .where(
                        CngTransaction.vehicle_id.in_(sub_vids),
                        CngTransaction.odometer_status.in_(["INITIAL", "VALID", "SHORT_DISTANCE"]),
                    )
                    .order_by(CngTransaction.vehicle_id, CngTransaction.refuel_date, CngTransaction.id)
                )
                for row in (await self._session.execute(stmt)).all():
                    prior_state[inv_map[int(row.vehicle_id)]] = (
                        float(row.odometer_km),
                        row.refuel_date,
                    )

        processed_rows, mono_warnings = apply_odometer_monotonicity_filter(
            deduped_valid,
            max_daily_km_limit=self._settings.max_daily_km_limit,
            existing_last_state=prior_state,
        )
        all_quarantine = quarantined + mono_warnings

        tx_payloads = [
            {
                "batch_id": batch_id,
                "vehicle_id": vehicle_ids[p.schema.plate_number],
                "row_fingerprint": compute_cng_fingerprint(p.schema),
                "refuel_date": p.schema.refuel_date,
                "refuel_time_str": p.schema.refuel_time_str,
                "garage_name": p.schema.garage_name,
                "volume_m3": p.schema.volume_m3,
                "odometer_km": p.schema.odometer_km if p.schema.odometer_km is not None else 0.0,
                "prev_valid_odometer_km": p.prev_valid_odometer_km,
                "delta_km": p.delta_km,
                "consumption_m3_per_100km": p.consumption_m3_per_100km,
                "odometer_status": p.odometer_status.value,
                "median_imputed_km": p.median_imputed_km,
                "unit_price_tl": p.schema.unit_price_tl,
                "route_code": p.schema.route_code,
                "extra_attrs_json": p.extra_attrs,
            }
            for p in processed_rows
        ]

        bs = self._settings.ingestion_batch_size
        for i in range(0, len(tx_payloads), bs):
            await self._session.execute(insert(CngTransaction), tx_payloads[i : i + bs])

        await self._bulk_save_quarantine(batch_id, SourceFileType.CNG_TRANSACTIONS, all_quarantine)
        return len(tx_payloads), len(all_quarantine), dup_skipped

    async def _process_diesel_transactions(
        self, batch_id: int, raw_rows: list[dict[str, Any]]
    ) -> tuple[int, int, int]:
        from fuel_analytics.domain.enums import QuarantineSeverity

        valid_rows, quarantined = validate_diesel_rows(raw_rows, self._settings)

        plates_map = {r.plate_number: (FuelType.DIESEL, "Merkez Garaj") for _, r, _ in valid_rows}
        vehicle_ids = await self._ensure_vehicles_map(plates_map)

        filtered_valid: list[tuple[int, DieselRawRowSchema, dict[str, Any]]] = []
        for idx, r, extra in valid_rows:
            if r.plate_number not in vehicle_ids:
                quarantined.append(
                    QuarantineEntry(
                        row_index=idx,
                        plate_hint=r.plate_number,
                        raw_row={"plate_number": r.plate_number, "volume_liters": r.volume_liters},
                        error_code="FUEL_TYPE_MISMATCH",
                        severity=QuarantineSeverity.REJECTED,
                        error_message_tr=(
                            f"{r.plate_number} plakalı araç CNG envanterinde kayıtlı; "
                            f"Motorin motoruna alınması engellendi."
                        ),
                    )
                )
            else:
                filtered_valid.append((idx, r, extra))

        candidate_fps = [compute_diesel_fingerprint(r) for _, r, _ in filtered_valid]
        existing_fps: set[str] = set()
        for i in range(0, len(candidate_fps), 900):
            sub = candidate_fps[i : i + 900]
            found = (
                await self._session.execute(
                    select(DieselTransaction.row_fingerprint).where(
                        DieselTransaction.row_fingerprint.in_(sub)
                    )
                )
            ).scalars().all()
            existing_fps.update(found)

        deduped_valid: list[tuple[int, DieselRawRowSchema, dict[str, Any]]] = []
        seen_in_batch: set[str] = set()
        dup_skipped = 0
        for item, fp in zip(filtered_valid, candidate_fps, strict=True):
            if fp in existing_fps or fp in seen_in_batch:
                dup_skipped += 1
                continue
            seen_in_batch.add(fp)
            deduped_valid.append(item)

        # Mevcut son dolum zamanlarını çek
        prior_ts: dict[str, datetime] = {}
        if vehicle_ids:
            v_ids = list(vehicle_ids.values())
            inv_map = {vid: p for p, vid in vehicle_ids.items()}
            for i in range(0, len(v_ids), 900):
                sub_vids = v_ids[i : i + 900]
                stmt = (
                    select(DieselTransaction.vehicle_id, DieselTransaction.refuel_timestamp)
                    .where(DieselTransaction.vehicle_id.in_(sub_vids))
                    .order_by(DieselTransaction.vehicle_id, DieselTransaction.refuel_timestamp)
                )
                for row in (await self._session.execute(stmt)).all():
                    prior_ts[inv_map[int(row.vehicle_id)]] = row.refuel_timestamp

        by_plate: dict[str, list[tuple[int, DieselRawRowSchema, dict[str, Any]]]] = defaultdict(list)
        for item in deduped_valid:
            by_plate[item[1].plate_number].append(item)

        tx_payloads: list[dict[str, Any]] = []
        n_start = self._settings.diesel_night_start_hour
        n_end = self._settings.diesel_night_end_hour

        for plate, items in by_plate.items():
            items_sorted = sorted(items, key=lambda x: (x[1].refuel_timestamp, x[0]))
            last_ts = prior_ts.get(plate)
            for _, schema, extra in items_sorted:
                delta_h: float | None = None
                if last_ts is not None:
                    # Timezone normalize fark
                    t_curr = schema.refuel_timestamp
                    t_prev = last_ts if last_ts.tzinfo else last_ts.replace(tzinfo=t_curr.tzinfo)
                    delta_h = round((t_curr - t_prev).total_seconds() / 3600.0, 3)

                hr = schema.refuel_timestamp.hour
                is_night = n_start <= hr < n_end
                tx_payloads.append(
                    {
                        "batch_id": batch_id,
                        "vehicle_id": vehicle_ids[plate],
                        "row_fingerprint": compute_diesel_fingerprint(schema),
                        "refuel_timestamp": schema.refuel_timestamp,
                        "station_name": schema.station_name,
                        "volume_liters": schema.volume_liters,
                        "prev_refuel_timestamp": last_ts,
                        "delta_hours": delta_h,
                        "hour_of_day": hr,
                        "is_night_refuel": is_night,
                        "odometer_km": schema.odometer_km,
                        "unit_price_tl": schema.unit_price_tl,
                        "route_code": schema.route_code,
                        "extra_attrs_json": extra,
                    }
                )
                last_ts = schema.refuel_timestamp

        bs = self._settings.ingestion_batch_size
        for i in range(0, len(tx_payloads), bs):
            await self._session.execute(insert(DieselTransaction), tx_payloads[i : i + bs])

        await self._bulk_save_quarantine(batch_id, SourceFileType.DIESEL_TRANSACTIONS, quarantined)
        return len(tx_payloads), len(quarantined), dup_skipped
