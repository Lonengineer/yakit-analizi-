from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from typing import Any

import numpy as np

from fuel_analytics.domain.enums import OdometerStatus, QuarantineSeverity
from fuel_analytics.ingestion.validators import CngRawRowSchema, QuarantineEntry


@dataclass(frozen=True, slots=True)
class ProcessedCngRow:
    """Monotonluk ve fiziksel hız filtresinden geçmiş CNG kaydı."""

    row_index: int
    schema: CngRawRowSchema
    extra_attrs: dict[str, Any]
    prev_valid_odometer_km: float | None
    delta_km: float | None
    consumption_m3_per_100km: float | None
    odometer_status: OdometerStatus
    median_imputed_km: float | None


def apply_odometer_monotonicity_filter(
    valid_rows: list[tuple[int, CngRawRowSchema, dict[str, Any]]],
    max_daily_km_limit: float = 1500.0,
    existing_last_state: dict[str, tuple[float, date]] | None = None,
) -> tuple[list[ProcessedCngRow], list[QuarantineEntry]]:
    """
    Karsan (CNG) kayıtlarını araç bazında kronolojik sıralayarak:
    1. Sayaç geri gitmelerini (ROLLBACK)
    2. Sıfır mesafe tekrarlarını (ZERO_DISTANCE)
    3. 24 saatte fiziksel sınırı aşan sıçramaları (IMPOSSIBLE_JUMP > 1500 km/gün)
    tespit eder, bozuk sayaçların sonraki temiz okumaları zehirlemesini engeller
    ve medyan adım büyüklüğü ile tahmini düzeltilmiş km (median_imputed_km) üretir.
    """
    prior_state = existing_last_state or {}
    by_plate: dict[str, list[tuple[int, CngRawRowSchema, dict[str, Any]]]] = defaultdict(list)
    for item in valid_rows:
        by_plate[item[1].plate_number].append(item)

    processed: list[ProcessedCngRow] = []
    warnings: list[QuarantineEntry] = []

    for plate, items in by_plate.items():
        # Tarih + kaynak satır sırasına göre deterministik sıralama
        items_sorted = sorted(items, key=lambda x: (x[1].refuel_date, x[0]))

        # Aracın tipik ikmal adımını bulmak için ön-tarama (yalnızca makul pozitif farklar)
        raw_kms = np.array([x[1].odometer_km for x in items_sorted], dtype=np.float64)
        diffs = np.diff(raw_kms)
        plausible_diffs = diffs[(diffs > 10.0) & (diffs <= max_daily_km_limit)]
        median_step = float(np.median(plausible_diffs)) if plausible_diffs.size > 0 else 280.0

        last_km: float | None = None
        last_date: date | None = None
        if plate in prior_state:
            last_km, last_date = prior_state[plate]

        for row_idx, schema, extra in items_sorted:
            if last_km is None or last_date is None:
                last_km = schema.odometer_km
                last_date = schema.refuel_date
                processed.append(
                    ProcessedCngRow(
                        row_index=row_idx,
                        schema=schema,
                        extra_attrs=extra,
                        prev_valid_odometer_km=None,
                        delta_km=None,
                        consumption_m3_per_100km=None,
                        odometer_status=OdometerStatus.INITIAL,
                        median_imputed_km=None,
                    )
                )
                continue

            delta = schema.odometer_km - last_km
            days_elapsed = max((schema.refuel_date - last_date).days, 1)
            allowed_max_delta = max_daily_km_limit * float(days_elapsed)

            if delta < 0:
                imputed = round(last_km + median_step, 1)
                warnings.append(
                    QuarantineEntry(
                        row_index=row_idx,
                        plate_hint=plate,
                        raw_row={
                            "plate_number": plate,
                            "refuel_date": schema.refuel_date.isoformat(),
                            "odometer_km": schema.odometer_km,
                            "prev_valid_km": last_km,
                            "volume_m3": schema.volume_m3,
                        },
                        error_code="ODOMETER_ROLLBACK",
                        severity=QuarantineSeverity.ISOLATED_WARNING,
                        error_message_tr=(
                            f"Sayaç geriye gitmesi tespit edildi: önceki geçerli sayaç {last_km:.0f} km iken "
                            f"{schema.odometer_km:.0f} km girilmiş ({delta:.0f} km). "
                            f"Kayıt tüketim ortalamasından izole edildi (medyan öneri: {imputed:.0f} km)."
                        ),
                    )
                )
                processed.append(
                    ProcessedCngRow(
                        row_index=row_idx,
                        schema=schema,
                        extra_attrs=extra,
                        prev_valid_odometer_km=last_km,
                        delta_km=None,
                        consumption_m3_per_100km=None,
                        odometer_status=OdometerStatus.ROLLBACK,
                        median_imputed_km=imputed,
                    )
                )
                continue

            if delta == 0:
                warnings.append(
                    QuarantineEntry(
                        row_index=row_idx,
                        plate_hint=plate,
                        raw_row={
                            "plate_number": plate,
                            "refuel_date": schema.refuel_date.isoformat(),
                            "odometer_km": schema.odometer_km,
                            "volume_m3": schema.volume_m3,
                        },
                        error_code="ODOMETER_ZERO_DISTANCE",
                        severity=QuarantineSeverity.ISOLATED_WARNING,
                        error_message_tr=(
                            f"Ardışık iki ikmalde aynı sayaç değeri ({schema.odometer_km:.0f} km) "
                            f"okundu; sıfıra bölme hatasını önlemek için tüketim hesabı izole edildi."
                        ),
                    )
                )
                processed.append(
                    ProcessedCngRow(
                        row_index=row_idx,
                        schema=schema,
                        extra_attrs=extra,
                        prev_valid_odometer_km=last_km,
                        delta_km=0.0,
                        consumption_m3_per_100km=None,
                        odometer_status=OdometerStatus.ZERO_DISTANCE,
                        median_imputed_km=round(last_km + median_step, 1),
                    )
                )
                continue

            if delta > allowed_max_delta:
                imputed = round(last_km + median_step, 1)
                warnings.append(
                    QuarantineEntry(
                        row_index=row_idx,
                        plate_hint=plate,
                        raw_row={
                            "plate_number": plate,
                            "refuel_date": schema.refuel_date.isoformat(),
                            "odometer_km": schema.odometer_km,
                            "prev_valid_km": last_km,
                            "delta_km": delta,
                            "days_elapsed": days_elapsed,
                        },
                        error_code="ODOMETER_IMPOSSIBLE_JUMP",
                        severity=QuarantineSeverity.ISOLATED_WARNING,
                        error_message_tr=(
                            f"{days_elapsed} günde {delta:.0f} km sıçrama tespit edildi "
                            f"(üst fiziksel limit: {allowed_max_delta:.0f} km). "
                            f"Bozuk sayaç kaydı izole edildi (medyan öneri: {imputed:.0f} km)."
                        ),
                    )
                )
                processed.append(
                    ProcessedCngRow(
                        row_index=row_idx,
                        schema=schema,
                        extra_attrs=extra,
                        prev_valid_odometer_km=last_km,
                        delta_km=None,
                        consumption_m3_per_100km=None,
                        odometer_status=OdometerStatus.IMPOSSIBLE_JUMP,
                        median_imputed_km=imputed,
                    )
                )
                continue

            # Sayısal koşullandırma (numerical conditioning) koruması:
            # Sabit m³ veya tüketim tavanı KULLANILMAZ (gerçek yüksek tüketimleri gizlememek için).
            # Yalnızca kat edilen mesafe aracın kendi tipik adımının %5'inden (veya 5 km'den) küçükse
            # tam sayı sayaç yuvarlama hatası (%20-%100 payda belirsizliği) nedeniyle oran tanımsızlaşır.
            min_conditioned_km = min(15.0, max(3.0, 0.05 * median_step))
            raw_consumption = (schema.volume_m3 / delta) * 100.0
            if delta < min_conditioned_km:
                warnings.append(
                    QuarantineEntry(
                        row_index=row_idx,
                        plate_hint=plate,
                        raw_row={
                            "plate_number": plate,
                            "refuel_date": schema.refuel_date.isoformat(),
                            "odometer_km": schema.odometer_km,
                            "prev_valid_km": last_km,
                            "delta_km": round(delta, 2),
                            "volume_m3": schema.volume_m3,
                        },
                        error_code="ODOMETER_SHORT_DISTANCE_SPIKE",
                        severity=QuarantineSeverity.ISOLATED_WARNING,
                        error_message_tr=(
                            f"Çok kısa mesafe adımı ({delta:.1f} km < {min_conditioned_km:.1f} km sayısal alt sınır) "
                            f"nedeniyle sayaç çözünürlük hatasını önlemek için tüketim hesabı izole edildi."
                        ),
                    )
                )
                processed.append(
                    ProcessedCngRow(
                        row_index=row_idx,
                        schema=schema,
                        extra_attrs=extra,
                        prev_valid_odometer_km=last_km,
                        delta_km=round(delta, 2),
                        consumption_m3_per_100km=None,
                        odometer_status=OdometerStatus.SHORT_DISTANCE,
                        median_imputed_km=None,
                    )
                )
                last_km = schema.odometer_km
                last_date = schema.refuel_date
                continue

            consumption = round(raw_consumption, 3)
            processed.append(
                ProcessedCngRow(
                    row_index=row_idx,
                    schema=schema,
                    extra_attrs=extra,
                    prev_valid_odometer_km=last_km,
                    delta_km=round(delta, 2),
                    consumption_m3_per_100km=consumption,
                    odometer_status=OdometerStatus.VALID,
                    median_imputed_km=None,
                )
            )
            last_km = schema.odometer_km
            last_date = schema.refuel_date

    return processed, warnings
