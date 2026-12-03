from __future__ import annotations

from typing import Any

from sqlalchemy import case, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from fuel_analytics.db.models import (
    CngTransaction,
    DieselTransaction,
    QuarantineRecord,
    Vehicle,
)
from fuel_analytics.domain.enums import FuelType, OdometerStatus, QuarantineSeverity


async def refresh_vehicle_quality_scores(session: AsyncSession) -> int:
    """
    N+1 sorgu yapmadan toplu (vectorized SQL) agregasyon ile tüm araçların
    0-100 Veri Kalite Skorunu (Eksiksizlik %35, Doğruluk %35, Tutarlılık %30) hesaplar.
    Binlerce araçta dahi milisaniyeler içinde tamamlanır.
    """
    vehicles = list((await session.execute(select(Vehicle))).scalars().all())
    if not vehicles:
        return 0

    # Karantina sayıları (plaka ipucu bazında)
    q_stmt = select(
        QuarantineRecord.plate_hint,
        func.sum(
            case((QuarantineRecord.severity == QuarantineSeverity.REJECTED.value, 1), else_=0)
        ).label("rejected_cnt"),
        func.sum(
            case((QuarantineRecord.severity == QuarantineSeverity.ISOLATED_WARNING.value, 1), else_=0)
        ).label("warning_cnt"),
    ).group_by(QuarantineRecord.plate_hint)
    q_map: dict[str, tuple[int, int]] = {
        str(row.plate_hint): (int(row.rejected_cnt or 0), int(row.warning_cnt or 0))
        for row in (await session.execute(q_stmt)).all()
        if row.plate_hint
    }

    # CNG istatistikleri
    cng_stmt = select(
        CngTransaction.vehicle_id,
        func.count(CngTransaction.id).label("total_cnt"),
        func.sum(
            case(
                (
                    CngTransaction.odometer_status.in_(
                        [OdometerStatus.VALID.value, OdometerStatus.INITIAL.value]
                    ),
                    1,
                ),
                else_=0,
            )
        ).label("consistent_cnt"),
    ).group_by(CngTransaction.vehicle_id)
    cng_map: dict[int, tuple[int, int]] = {
        int(row.vehicle_id): (int(row.total_cnt or 0), int(row.consistent_cnt or 0))
        for row in (await session.execute(cng_stmt)).all()
    }

    # Motorin istatistikleri
    diesel_stmt = select(
        DieselTransaction.vehicle_id,
        func.count(DieselTransaction.id).label("total_cnt"),
        func.sum(
            case(
                (
                    (DieselTransaction.delta_hours.is_(None))
                    | (DieselTransaction.delta_hours >= 0.25),
                    1,
                ),
                else_=0,
            )
        ).label("consistent_cnt"),
    ).group_by(DieselTransaction.vehicle_id)
    diesel_map: dict[int, tuple[int, int]] = {
        int(row.vehicle_id): (int(row.total_cnt or 0), int(row.consistent_cnt or 0))
        for row in (await session.execute(diesel_stmt)).all()
    }

    updates: list[dict[str, Any]] = []
    for v in vehicles:
        rejected_cnt, warning_cnt = q_map.get(v.plate_number, (0, 0))
        if v.fuel_type == FuelType.CNG.value:
            total_tx, consistent_tx = cng_map.get(v.id, (0, 0))
        else:
            total_tx, consistent_tx = diesel_map.get(v.id, (0, 0))

        # 1. Eksiksizlik (Completeness): Profil alanları + işlem mevcudiyeti
        profile_fields = [v.manufacture_year, v.passenger_capacity, v.current_garage]
        present_profile = sum(1 for f in profile_fields if f is not None and f != "")
        completeness = (present_profile / len(profile_fields)) * (100.0 if total_tx > 0 else 60.0)

        # 2. Doğruluk (Validity): Geçerli satır / (Geçerli + Reddedilen)
        denom_validity = total_tx + rejected_cnt
        validity = (total_tx / denom_validity * 100.0) if denom_validity > 0 else 100.0

        # 3. Tutarlılık (Consistency): Monoton ve çelişkisiz kayıt oranı
        if total_tx > 0:
            consistency = max(0.0, (consistent_tx / total_tx) * 100.0 - (warning_cnt * 2.5))
        else:
            consistency = 100.0

        overall = round(0.35 * completeness + 0.35 * validity + 0.30 * consistency, 1)
        overall = max(0.0, min(100.0, overall))

        updates.append(
            {
                "id": v.id,
                "data_quality_score": overall,
                "quality_metrics_json": {
                    "completeness": round(completeness, 1),
                    "validity": round(validity, 1),
                    "consistency": round(consistency, 1),
                    "valid_transactions": total_tx,
                    "rejected_rows": rejected_cnt,
                    "isolated_warnings": warning_cnt,
                },
            }
        )

    if updates:
        await session.execute(update(Vehicle), updates)
        await session.commit()

    return len(updates)
