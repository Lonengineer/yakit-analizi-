from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime

from fuel_analytics.domain.enums import FuelType
from fuel_analytics.ingestion.validators import FleetSummaryRowSchema


@dataclass(frozen=True, slots=True)
class ReconciledVehicleSpec:
    """Mutabakat sonrası tekilleştirilmiş araç profili."""

    plate_number: str
    brand: str
    model: str
    fuel_type: FuelType
    body_type: str
    manufacture_year: int | None
    current_garage: str
    passenger_capacity: int | None
    tank_capacity: float | None
    duplicate_count: int


@dataclass(frozen=True, slots=True)
class ReconciliationAuditItem:
    """Her karne satırı için mutabakat karar kaydı."""

    plate_number: str
    garage_name: str
    period_label: str
    active_hours: float | None
    reported_avg_km: float | None
    avg_passengers: float | None
    is_duplicate_plate: bool
    resolution_action: str
    resolution_note_tr: str


def reconcile_fleet_summary(
    rows: list[tuple[int, FleetSummaryRowSchema]],
    reference_year: int | None = None,
) -> tuple[list[ReconciledVehicleSpec], list[ReconciliationAuditItem]]:
    """
    22 satırlık karne ile 20 araçlık (veya binlerce araçlık) filo arasındaki
    mükerrer plaka kayıtlarını garaj transferi ve dönem tekrarı bazında uzlaştırır.
    """
    current_year = reference_year or datetime.now(UTC).year
    grouped: dict[str, list[FleetSummaryRowSchema]] = defaultdict(list)
    for _, item in rows:
        grouped[item.plate_number].append(item)

    reconciled_vehicles: list[ReconciledVehicleSpec] = []
    audit_logs: list[ReconciliationAuditItem] = []

    for plate, entries in grouped.items():
        is_dup = len(entries) > 1
        garages = {e.garage_name for e in entries}

        # En güncel/aktif kaydı birincil profil olarak seç
        primary = max(entries, key=lambda x: x.active_hours or 0.0)
        mfg_year = primary.manufacture_year
        if mfg_year is None and primary.vehicle_age is not None:
            mfg_year = current_year - primary.vehicle_age

        reconciled_vehicles.append(
            ReconciledVehicleSpec(
                plate_number=plate,
                brand=primary.brand,
                model=primary.model,
                fuel_type=primary.fuel_type,
                body_type=primary.body_type,
                manufacture_year=mfg_year,
                current_garage=primary.garage_name,
                passenger_capacity=primary.passenger_capacity,
                tank_capacity=primary.tank_capacity,
                duplicate_count=len(entries) - 1,
            )
        )

        for idx, entry in enumerate(entries):
            if not is_dup:
                action = "PRIMARY_SINGLE"
                note = "Tekil plaka kaydı doğrudan ana araç envanterine eşleştirildi."
            elif len(garages) > 1:
                action = "GARAGE_TRANSFER_MERGED"
                note = (
                    f"Mükerrer plaka ({len(entries)} kayıt) farklı garajlarda "
                    f"({', '.join(sorted(garages))}) görüldü; garaj rotasyonu olarak birleştirildi, "
                    f"aktif garaj '{primary.garage_name}' olarak atandı."
                )
            else:
                action = "DUPLICATE_SNAPSHOT_DEDUPED" if idx > 0 else "PRIMARY_DEDUPED"
                note = (
                    f"Aynı garajda ('{entry.garage_name}') mükerrer karne satırı saptandı; "
                    f"çift sayımı önlemek üzere tekilleştirildi."
                )

            audit_logs.append(
                ReconciliationAuditItem(
                    plate_number=plate,
                    garage_name=entry.garage_name,
                    period_label=entry.period_label,
                    active_hours=entry.active_hours,
                    reported_avg_km=entry.reported_avg_km,
                    avg_passengers=entry.avg_passengers,
                    is_duplicate_plate=is_dup,
                    resolution_action=action,
                    resolution_note_tr=note,
                )
            )

    return reconciled_vehicles, audit_logs
