from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any

import numpy as np


@dataclass(frozen=True, slots=True)
class SyntheticFleetBundle:
    """Rapor spesifikasyonuna veya yüksek ölçekli yük testlerine uygun sentetik veri paketi."""

    fleet_summary_rows: list[dict[str, Any]]
    cng_rows: list[dict[str, Any]]
    diesel_rows: list[dict[str, Any]]
    description: str


def generate_synthetic_fleet_bundle(
    bus_count: int = 20,
    records_per_bus: int | None = None,
    include_anomalies: bool = True,
    include_corrupted_rows: bool = True,
    seed: int = 42,
) -> SyntheticFleetBundle:
    """
    bus_count == 20 ve records_per_bus is None olduğunda PDF raporundaki
    birebir envanteri üretir:
      - 20 tekil araç (10 Karsan CNG + 10 Mercedes-Benz Motorin)
      - 22 satırlık karne (2 mükerrer plaka: 1 garaj transferi + 1 aynı garaj tekrarı)
      - 453 geçerli CNG kaydı + 546 geçerli Motorin kaydı = 999 ikmal kaydı
    bus_count > 20 olduğunda (ör. 500, 1000, 3000 otobüs) vektörel ve yüksek hızlı
    ölçeklenebilirlik test verisi üretir.
    """
    rng = np.random.default_rng(seed)
    cng_bus_count = max(1, bus_count // 2)
    diesel_bus_count = max(1, bus_count - cng_bus_count)

    is_pdf_reference = bus_count == 20 and records_per_bus is None
    garages = ["Merkez Garaj", "Doğu Garajı", "Batı Garajı"]
    stations = ["A İstasyonu (Merkez)", "B İstasyonu (Doğu)", "Kuzey İstasyonu"]

    fleet_summary: list[dict[str, Any]] = []
    cng_plates: list[tuple[str, str, int]] = []
    diesel_plates: list[tuple[str, str, int]] = []

    for i in range(1, cng_bus_count + 1):
        plate = f"16 BL {100 + i}"
        garage = garages[i % len(garages)]
        year = int(2016 + (i % 8))
        cng_plates.append((plate, garage, year))
        fleet_summary.append(
            {
                "Plaka": plate,
                "Marka": "Karsan",
                "Model": "Atak CNG",
                "Yakıt Tipi": "CNG",
                "Gövde Tipi": "Standart",
                "Model Yılı": year,
                "Garaj": garage,
                "Dönem": "01.09-19.10",
                "Aktif Saat": round(float(rng.uniform(280, 420)), 1),
                "Ortalama Km": round(float(rng.uniform(240, 340)), 1),
                "Ortalama Yolcu": round(float(rng.uniform(45, 78)), 1),
                "Kapasite": 85,
            }
        )

    for i in range(1, diesel_bus_count + 1):
        plate = f"34 MB {200 + i}"
        garage = garages[(i + 1) % len(garages)]
        year = int(2015 + (i % 9))
        diesel_plates.append((plate, garage, year))
        fleet_summary.append(
            {
                "Plaka": plate,
                "Marka": "Mercedes-Benz",
                "Model": "Conecto Körüklü",
                "Yakıt Tipi": "Motorin",
                "Gövde Tipi": "Körüklü",
                "Model Yılı": year,
                "Garaj": garage,
                "Dönem": "01.09-19.10",
                "Aktif Saat": round(float(rng.uniform(310, 460)), 1),
                "Ortalama Km": round(float(rng.uniform(270, 380)), 1),
                "Ortalama Yolcu": round(float(rng.uniform(90, 145)), 1),
                "Kapasite": 160,
            }
        )

    # PDF spesifikasyonu: 22 satırlık karne (20 araç + 2 mükerrer plaka)
    if len(cng_plates) >= 1 and len(diesel_plates) >= 1:
        fleet_summary.append(
            {
                "Plaka": cng_plates[0][0],
                "Marka": "Karsan",
                "Model": "Atak CNG",
                "Yakıt Tipi": "CNG",
                "Gövde Tipi": "Standart",
                "Model Yılı": cng_plates[0][2],
                "Garaj": "Merkez Garaj" if cng_plates[0][1] != "Merkez Garaj" else "Batı Garajı",
                "Dönem": "01.09-19.10 (Ek Rotasyon)",
                "Aktif Saat": 95.0,
                "Ortalama Km": 255.0,
                "Ortalama Yolcu": 52.0,
                "Kapasite": 85,
            }
        )
        fleet_summary.append(
            {
                "Plaka": diesel_plates[0][0],
                "Marka": "Mercedes-Benz",
                "Model": "Conecto Körüklü",
                "Yakıt Tipi": "Motorin",
                "Gövde Tipi": "Körüklü",
                "Model Yılı": diesel_plates[0][2],
                "Garaj": diesel_plates[0][1],
                "Dönem": "01.09-19.10 (Mükerrer Kopya)",
                "Aktif Saat": 320.0,
                "Ortalama Km": 295.0,
                "Ortalama Yolcu": 110.0,
                "Kapasite": 160,
            }
        )

    # CNG Kayıtları Üretimi (PDF referansında tam 453 geçerli kayıt)
    cng_counts = (
        [46, 46, 46, 45, 45, 45, 45, 45, 45, 45]
        if is_pdf_reference
        else [records_per_bus or 45] * cng_bus_count
    )
    cng_rows: list[dict[str, Any]] = []
    start_day = date(2026, 9, 1)

    for b_idx, (plate, garage, year) in enumerate(cng_plates):
        n_tx = cng_counts[b_idx]
        age_factor = max(0, 2026 - year) * 0.45
        base_rate = 37.5 + age_factor  # m3 / 100 km
        curr_km = float(110_000 + b_idx * 8_500)

        for step in range(n_tx):
            tx_date = start_day + timedelta(days=step)
            dist = float(rng.lognormal(mean=np.log(260.0), sigma=0.58))
            dist = max(55.0, min(580.0, dist))
            rate = float(rng.normal(loc=base_rate, scale=1.4))

            # Anomali enjeksiyonları
            if include_anomalies and b_idx == 1 and step >= n_tx - 5:
                # Sinsi tüketim artışı (EWMA erken arıza teşhisi: adım adım +1.8 m3/100km artış)
                rate = base_rate + 2.5 * (step - (n_tx - 6))
            elif include_anomalies and b_idx == 3 and step == n_tx - 3:
                # Ani Shewhart SPC > 3 sigma aşımı
                rate = base_rate + 19.5

            curr_km = round(curr_km + dist, 1)
            vol_m3 = round((dist * rate) / 100.0, 2)
            vol_m3 = min(vol_m3, 420.0)

            cng_rows.append(
                {
                    "Plaka": plate,
                    "Alım Günü": tx_date.isoformat(),
                    "Garaj": garage,
                    "m³": vol_m3,
                    "Son Km": curr_km,
                }
            )

    # Motorin Kayıtları Üretimi (PDF referansında tam 546 geçerli kayıt)
    diesel_counts = (
        [55, 55, 55, 55, 55, 55, 54, 54, 54, 54]
        if is_pdf_reference
        else [records_per_bus or 50] * diesel_bus_count
    )
    diesel_rows: list[dict[str, Any]] = []
    base_ts = datetime(2026, 9, 1, 7, 30, tzinfo=UTC)

    for b_idx, (plate, _garage, _year) in enumerate(diesel_plates):
        n_tx = diesel_counts[b_idx]
        curr_ts = base_ts + timedelta(minutes=int(b_idx * 9))
        station = stations[b_idx % len(stations)]

        for step in range(n_tx):
            # Doğal çok-ölçekli lognormal miktar (Benford yasasına doğal uyum sağlar!)
            vol_liters = round(float(rng.lognormal(mean=np.log(135.0), sigma=0.72)), 2)
            vol_liters = max(22.0, min(490.0, vol_liters))

            # Normalde 16-26 saat aralıkla dolum, sabah 07:00-09:00 istasyon yoğunluğu
            gap_hours = float(rng.uniform(18.0, 27.0))
            curr_ts = curr_ts + timedelta(hours=gap_hours)
            # Gündüz vardiyasına hizala
            if curr_ts.hour < 6 or curr_ts.hour > 21:
                curr_ts = curr_ts.replace(hour=int(rng.choice([7, 8, 8, 17, 18])), minute=int(rng.integers(0, 59)))

            if include_anomalies and b_idx == 1 and step == n_tx - 4:
                # PDF Somut Örnek: 4 saat sonra ikinci yüksek litreli mükerrer dolum!
                prev_ts = diesel_rows[-1]["Tarih-Saat"]
                prev_dt = datetime.fromisoformat(str(prev_ts))
                curr_ts = prev_dt + timedelta(hours=3, minutes=45)
                vol_liters = 192.5
            elif include_anomalies and b_idx == 4 and step in {n_tx - 6, n_tx - 2}:
                # Gece 03:15 şüpheli mesai dışı yüksek dolum
                curr_ts = curr_ts.replace(hour=3, minute=15)
                vol_liters = 268.0
            elif include_anomalies and station == "Kuzey İstasyonu" and step % 2 == 0:
                # Kuzey İstasyonunda manuel fiş şüphesi (7 ve 8 ile başlayan yapay rakamlar)
                lead = int(rng.choice([7, 8]))
                vol_liters = round(float(lead * 10 + rng.uniform(1.1, 9.8)), 2)

            diesel_rows.append(
                {
                    "Plaka": plate,
                    "Tarih-Saat": curr_ts.isoformat(),
                    "İstasyon": station,
                    "Litre": vol_liters,
                }
            )

    if include_corrupted_rows:
        # Karantina ve monotonluk filtrelerini test eden bozuk / uç kayıtlar
        cng_rows.append(
            {
                "Plaka": cng_plates[0][0],
                "Alım Günü": "2026-10-25",
                "Garaj": "Merkez Garaj",
                "m³": -45.0,  # Negatif yakıt -> REJECTED karantina
                "Son Km": 135000.0,
            }
        )
        diesel_rows.append(
            {
                "Plaka": "",  # Eksik plaka -> REJECTED karantina
                "Tarih-Saat": "bozuk-tarih",
                "İstasyon": "A İstasyonu (Merkez)",
                "Litre": 150.0,
            }
        )

    return SyntheticFleetBundle(
        fleet_summary_rows=fleet_summary,
        cng_rows=cng_rows,
        diesel_rows=diesel_rows,
        description=(
            f"{bus_count} otobüs ({cng_bus_count} CNG + {diesel_bus_count} Motorin), "
            f"{len(fleet_summary)} karne satırı, {len(cng_rows)} CNG + {len(diesel_rows)} Motorin kaydı."
        ),
    )
