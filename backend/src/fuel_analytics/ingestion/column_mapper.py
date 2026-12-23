from __future__ import annotations

import difflib
import re
from dataclasses import dataclass
from typing import Any

TR_CHAR_MAP = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")

COLUMN_ALIASES: dict[str, str] = {
    # Plaka
    "plaka": "plate_number",
    "plaka_kaynak": "plate_number",
    "arac_plaka": "plate_number",
    "arac_plakasi": "plate_number",
    "otobus_plaka": "plate_number",
    "otobus_plakasi": "plate_number",
    "arac_no": "plate_number",
    "filo_no": "plate_number",
    "otobus_no": "plate_number",
    "arac_id": "plate_number",
    "vehicle_id": "plate_number",
    "vehicle_plate": "plate_number",
    "bus_plate": "plate_number",
    "plate": "plate_number",
    "plate_number": "plate_number",
    # Marka / Model / Yakıt / Gövde / Yıl
    "marka": "brand",
    "marka_envanter": "brand",
    "arac_markasi": "brand",
    "brand": "brand",
    "model": "model",
    "model_envanter": "model",
    "arac_modeli": "model",
    "arac_modeli_kaynak": "model",
    "arac_modeli_sefer_kaynagi": "model",
    "kaynak_arac_modeli": "model",
    "yakit_tipi": "fuel_type",
    "yakit": "fuel_type",
    "yakit_turu": "fuel_type",
    "urun": "fuel_product_hint",
    "fuel_type": "fuel_type",
    "govde_tipi": "body_type",
    "kasa_tipi": "body_type",
    "body_type": "body_type",
    "model_yili": "manufacture_year",
    "uretim_yili": "manufacture_year",
    "yil": "manufacture_year",
    "manufacture_year": "manufacture_year",
    "yas": "vehicle_age",
    "yas_2026_yil": "vehicle_age",
    "arac_yasi": "vehicle_age",
    "vehicle_age": "vehicle_age",
    # Garaj ve İstasyon
    "garaj": "garage_name",
    "garaj_kaynak": "garage_name",
    "bagli_garaj": "garage_name",
    "otobusun_bagli_oldugu_garaj": "garage_name",
    "aracin_bagli_oldugu_garaj": "garage_name",
    "bagli_oldugu_garaj": "garage_name",
    "sube": "garage_name",
    "bolge": "garage_name",
    "isletme": "garage_name",
    "garage": "garage_name",
    "garage_name": "garage_name",
    "istasyon": "station_name",
    "dolum_istasyonu": "station_name",
    "yakit_alinan_istasyon": "station_name",
    "yakit_alinan_istasyonlar": "station_name",
    "alinan_istasyon": "station_name",
    "pompa_istasyonu": "station_name",
    "pompa": "station_name",
    "akaryakit_istasyonu": "station_name",
    "station": "station_name",
    "station_name": "station_name",
    # Karne özet metrikleri
    "donem": "period_label",
    "period": "period_label",
    "period_label": "period_label",
    "aktif_saat": "active_hours",
    "calisma_saati": "active_hours",
    "aracin_ortalama_aktif_kullanim_saati": "active_hours",
    "ortalama_aktif_kullanim_saati": "active_hours",
    "aktif_kullanim_saati": "active_hours",
    "active_hours": "active_hours",
    "ortalama_km": "reported_avg_km",
    "ortalama_kilometre": "reported_avg_km",
    "ort_km": "reported_avg_km",
    "reported_avg_km": "reported_avg_km",
    "ortalama_yolcu": "avg_passengers",
    "ortalama_yolcu_sayisi": "avg_passengers",
    "ort_yolcu": "avg_passengers",
    "avg_passengers": "avg_passengers",
    "kapasite": "passenger_capacity",
    "kapasite_kaynak": "passenger_capacity",
    "yolcu_kapasitesi": "passenger_capacity",
    "arac_kapasitesi_kisi": "passenger_capacity",
    "arac_kapasitesi": "passenger_capacity",
    "otobus_kapasitesi": "passenger_capacity",
    "passenger_capacity": "passenger_capacity",
    "tank_kapasitesi": "tank_capacity",
    "depo_kapasitesi": "tank_capacity",
    "tank_capacity": "tank_capacity",
    # CNG kolonları
    "alim_gunu": "refuel_date",
    "dolum_tarihi": "refuel_date",
    "islem_tarihi": "refuel_date",
    "fis_tarihi": "refuel_date",
    "tuketim_tarihi": "refuel_date",
    "date": "refuel_date",
    "refuel_dt": "refuel_date",
    "tarih": "refuel_date",
    "tarih_kaynak": "refuel_date",
    "gozlem_gunu": "refuel_date",
    "refuel_date": "refuel_date",
    "alim_saati": "refuel_time_str",
    "dolum_saati": "refuel_time_str",
    "fis_saati": "refuel_time_str",
    "islem_saati": "refuel_time_str",
    "time": "refuel_time_str",
    "saat": "refuel_time_str",
    "sefer_acma_saati": "refuel_time_str",
    "acma_saati_kaynak": "refuel_time_str",
    "refuel_time_str": "refuel_time_str",
    "m3": "volume_m3",
    "gaz_m3": "volume_m3",
    "gaz_miktari": "volume_m3",
    "cng_miktari": "volume_m3",
    "dolum_m3": "volume_m3",
    "tuketim_m3": "volume_m3",
    "cng_m3": "volume_m3",
    "alinan_m3": "volume_m3",
    "miktar_m3": "volume_m3",
    "toplam_cng_m3": "total_cng_m3",
    "volume_m3": "volume_m3",
    "son_km": "odometer_km",
    "son_kilometre": "odometer_km",
    "kilometre": "odometer_km",
    "kilometre_kaynak": "odometer_km",
    "son_alimdaki_km": "odometer_km",
    "sayac_km": "odometer_km",
    "guncel_km": "odometer_km",
    "odometre": "odometer_km",
    "km_sayaci": "odometer_km",
    "son_sayac": "odometer_km",
    "arac_km": "odometer_km",
    "odometer": "odometer_km",
    "sayac": "odometer_km",
    "km": "odometer_km",
    "odometer_km": "odometer_km",
    # Motorin kolonları
    "tarih_saat": "refuel_timestamp",
    "alim_tarihi_ve_saati": "refuel_timestamp",
    "alim_tarih_saat": "refuel_timestamp",
    "alim_zamani": "refuel_timestamp",
    "dolum_tarih_saat": "refuel_timestamp",
    "fis_tarih_saati": "refuel_timestamp",
    "datetime": "refuel_timestamp",
    "dolum_zamani": "refuel_timestamp",
    "islem_zamani": "refuel_timestamp",
    "timestamp": "refuel_timestamp",
    "refuel_timestamp": "refuel_timestamp",
    "litre": "volume_liters",
    "alinan_litre": "volume_liters",
    "motorin_litre": "volume_liters",
    "miktar_litre": "volume_liters",
    "yakit_litresi": "volume_liters",
    "dolum_litresi": "volume_liters",
    "yakit_miktari_l": "volume_liters",
    "motorin_miktari": "volume_liters",
    "liters": "volume_liters",
    "fuel_liters": "volume_liters",
    "toplam_motorin_l": "total_diesel_liters",
    "volume_liters": "volume_liters",
    # Opsiyonel gelecek kolonlar
    "birim_fiyat": "unit_price_tl",
    "fiyat_tl": "unit_price_tl",
    "unit_price_tl": "unit_price_tl",
    "hat": "route_code",
    "hat_id": "route_code",
    "hat_id_kaynak": "route_code",
    "hat_kodu": "route_code",
    "hat_no": "route_no",
    "hat_no_kaynak": "route_no",
    "guzergah": "route_name",
    "route_code": "route_code",
}

CANONICAL_LABELS_TR: dict[str, str] = {
    "plate_number": "Araç Plakası / ID",
    "brand": "Marka",
    "model": "Model",
    "fuel_type": "Yakıt Tipi",
    "fuel_product_hint": "Yakıt Ürünü (Otomatik Tip İpucu)",
    "body_type": "Gövde Tipi",
    "manufacture_year": "Model Yılı",
    "vehicle_age": "Araç Yaşı",
    "garage_name": "Bağlı Garaj",
    "station_name": "Dolum İstasyonu",
    "period_label": "Dönem Etiketi",
    "active_hours": "Aktif Kullanım Saati",
    "reported_avg_km": "Ortalama / Dönem KM",
    "avg_passengers": "Ortalama / Dönem Yolcu",
    "passenger_capacity": "Yolcu Kapasitesi",
    "tank_capacity": "Depo Kapasitesi",
    "refuel_date": "İkmal Tarihi",
    "refuel_time_str": "İkmal Saati",
    "volume_m3": "Alınan CNG Miktarı (m³)",
    "total_cng_m3": "Toplam CNG (m³)",
    "odometer_km": "Sayaç Kilometresi (KM)",
    "refuel_timestamp": "İkmal Tarih & Saati",
    "volume_liters": "Alınan Motorin (Litre)",
    "total_diesel_liters": "Toplam Motorin (L)",
    "unit_price_tl": "Birim Fiyat (₺)",
    "route_code": "Hat Kodu / ID",
    "route_no": "Hat Numarası",
    "route_name": "Güzergâh Adı",
}

META_IGNORE_KEYS = {"sira", "yakit_sirasi"}


@dataclass(frozen=True, slots=True)
class ColumnMappingInsight:
    """Önizleme sihirbazında gösterilecek akıllı başlık eşleştirme bilgisi."""

    raw_header: str
    normalized_key: str
    canonical_field: str
    canonical_label_tr: str
    match_type: str  # EXACT | SYNONYM | FUZZY | NEW_EXTRA
    confidence: float


def _clean_slug(raw_col: str) -> str:
    cleaned = raw_col.strip().translate(TR_CHAR_MAP).lower()
    cleaned = cleaned.replace("³", "3").replace("−", "_")
    return re.sub(r"[^a-z0-9]+", "_", cleaned).strip("_")


def _strip_parenthetical_slug(raw_col: str) -> str:
    without_parens = re.sub(r"\([^)]*\)", " ", raw_col)
    return _clean_slug(without_parens)


def _heuristic_semantic_match(slug: str, base_slug: str) -> tuple[str | None, float]:
    """Sözlükte birebir yer almayan yeni/farklı adlandırılmış kolonları anahtar kelime ve bulanık benzerlikle yakalar."""
    tokens = set(slug.split("_"))

    # 1. Plaka varyasyonları
    if "plaka" in tokens or "plakasi" in tokens:
        return "plate_number", 0.94

    # 2. Tarih + Saat birlikteyse -> refuel_timestamp
    if ("tarih" in tokens or "tarihi" in tokens) and ("saat" in tokens or "saati" in tokens or "zaman" in tokens):
        return "refuel_timestamp", 0.95

    # 3. Garaj varyasyonları
    if "garaj" in tokens or "garaji" in tokens:
        return "garage_name", 0.93

    # 4. İstasyon varyasyonları
    if "istasyon" in tokens or "istasyonu" in tokens or "istasyonlar" in tokens:
        return "station_name", 0.93

    # 5. Kilometre / Sayaç varyasyonları (sefer km ve hat uzunluğu ile karışmaması için korunaklı)
    if (
        ("kilometre" in tokens or "km" in tokens or "sayac" in tokens)
        and "sefer" not in tokens
        and "hat" not in tokens
        and "ortalama" not in tokens
        and "tahmini" not in tokens
        and "0" not in tokens
    ):
        return "odometer_km", 0.91

    # 6. CNG m³ miktarı varyasyonları
    if ("m3" in tokens or "cng" in tokens) and "toplam" not in tokens and "birim" not in tokens:
        if {"miktar", "alinan", "dolum", "gaz", "m3"} & tokens:
            return "volume_m3", 0.92

    # 7. Motorin Litre varyasyonları
    if ("litre" in tokens or "litresi" in tokens) and "toplam" not in tokens:
        return "volume_liters", 0.92

    # 8. Kapasite varyasyonları
    if "kapasite" in tokens or "kapasitesi" in tokens:
        if "depo" in tokens or "tank" in tokens:
            return "tank_capacity", 0.90
        return "passenger_capacity", 0.90

    # 9. Bulanık (Fuzzy) Dizi Benzerliği (difflib)
    candidates = list(COLUMN_ALIASES.keys())
    best_match = difflib.get_close_matches(base_slug or slug, candidates, n=1, cutoff=0.84)
    if best_match:
        return COLUMN_ALIASES[best_match[0]], 0.86

    return None, 0.0


def resolve_column_key_with_meta(raw_col: str) -> ColumnMappingInsight:
    """Ham başlığı hem standart alana çevirir hem de nasıl eşleştiğinin (Tam / Eş Anlamlı / Bulanık / Yeni) bilgisini üretir."""
    slug = _clean_slug(raw_col)
    base_slug = _strip_parenthetical_slug(raw_col)

    if slug in COLUMN_ALIASES:
        canon = COLUMN_ALIASES[slug]
        m_type = "EXACT" if slug == canon or slug in {"plaka", "marka", "model", "tarih", "saat", "istasyon", "garaj", "litre", "m3"} else "SYNONYM"
        return ColumnMappingInsight(
            raw_header=raw_col,
            normalized_key=slug,
            canonical_field=canon,
            canonical_label_tr=CANONICAL_LABELS_TR.get(canon, canon),
            match_type=m_type,
            confidence=1.0 if m_type == "EXACT" else 0.97,
        )

    # Parantez içi "(kaynak)", "(envanter)" vb. temizlendiğinde eşleşiyor mu? (Yalnızca anlam daraltmayan kolonlarda)
    if base_slug and base_slug in COLUMN_ALIASES and base_slug not in {"sefer", "yolcu", "dakika"}:
        canon = COLUMN_ALIASES[base_slug]
        return ColumnMappingInsight(
            raw_header=raw_col,
            normalized_key=slug,
            canonical_field=canon,
            canonical_label_tr=CANONICAL_LABELS_TR.get(canon, canon),
            match_type="SYNONYM",
            confidence=0.95,
        )

    heur_canon, conf = _heuristic_semantic_match(slug, base_slug)
    if heur_canon is not None:
        return ColumnMappingInsight(
            raw_header=raw_col,
            normalized_key=slug,
            canonical_field=heur_canon,
            canonical_label_tr=CANONICAL_LABELS_TR.get(heur_canon, heur_canon),
            match_type="FUZZY",
            confidence=conf,
        )

    return ColumnMappingInsight(
        raw_header=raw_col,
        normalized_key=slug,
        canonical_field=slug,
        canonical_label_tr="Yeni Ek Başlık (Kayıpsız Saklanır)",
        match_type="NEW_EXTRA",
        confidence=1.0,
    )


def normalize_column_key(raw_col: str) -> str:
    """Türkçe karakterleri, parantez eklerini ve eş anlamlı başlıkları standart kolon adına eşler."""
    return resolve_column_key_with_meta(raw_col).canonical_field


def inspect_headers(raw_headers: list[str]) -> list[ColumnMappingInsight]:
    """Dosyadaki tüm kolon başlıklarını analiz edip eşleştirme raporunu döner."""
    insights: list[ColumnMappingInsight] = []
    for h in raw_headers:
        txt = str(h).strip()
        if not txt or txt.lower().startswith("unnamed:"):
            continue
        insights.append(resolve_column_key_with_meta(txt))
    return insights


def normalize_plate(raw_plate: Any) -> str:
    """Plakayı standart büyük harf formata ('34 AB 1234', 'ARC_7893B2' veya 'M1') çevirir."""
    if raw_plate is None or (isinstance(raw_plate, float) and raw_plate != raw_plate):
        return ""
    text = str(raw_plate).strip().upper()
    if not text or text in {"NAN", "NONE", "NULL", "TOPLAM", "GENEL TOPLAM", "ORTALAMA"}:
        return ""
    # Anonimleştirilmiş ID formatını ('ARC_7893B2', 'VHC_904D56') alt çizgisiyle koru
    if re.match(r"^[A-Z]{2,5}_[A-Z0-9]{3,12}$", text):
        return text
    text = re.sub(r"[-_./]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    # Bitişik yazılmış plakaları ('16BL101' -> '16 BL 101') düzenli hale getirir
    match = re.match(r"^(\d{2})\s*([A-ZÇĞİÖŞÜ]{1,4})\s*(\d{2,5})$", text)
    if match:
        return f"{match.group(1)} {match.group(2)} {match.group(3)}"
    return text


def map_raw_row(raw_dict: dict[str, Any], known_fields: set[str]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Ham satırı bilinen alanlara ve tak-çalıştır 'extra_attrs_json' sözlüğüne ayırır."""
    mapped: dict[str, Any] = {}
    extra: dict[str, Any] = {}
    for raw_k, val in raw_dict.items():
        insight = resolve_column_key_with_meta(str(raw_k))
        norm_k = insight.canonical_field
        # NaN kontrolü
        if val != val:  # float('nan') != float('nan')
            val = None
        if norm_k in known_fields:
            # Aynı standart alana birden fazla kolon düşerse dolu olanı tercih et
            if mapped.get(norm_k) is None and val is not None:
                mapped[norm_k] = val
        elif val is not None and str(val).strip() != "":
            extra[insight.normalized_key] = val

    # CNG'de garaj boşsa fakat istasyon kolonu varsa (ör: 'YAZIR') garaj alanını istasyondan besle
    if (
        "garage_name" in known_fields
        and not mapped.get("garage_name")
        and extra.get("istasyon")
    ):
        mapped["garage_name"] = str(extra["istasyon"]).strip()

    return mapped, extra
