from __future__ import annotations

import io
from dataclasses import dataclass
from typing import Any

import pandas as pd

from fuel_analytics.core.exceptions import IngestionFileError
from fuel_analytics.ingestion.column_mapper import (
    ColumnMappingInsight,
    _clean_slug,
    inspect_headers,
)


@dataclass(frozen=True, slots=True)
class ParsedSheetBundle:
    """Çok sayfalı bir Excel çalışma kitabındaki tek bir sayfanın çözümlenmiş paketi."""

    sheet_name: str
    detected_kind: str  # CNG_TRANSACTIONS | DIESEL_TRANSACTIONS | FLEET_SUMMARY | MONTHLY_TOTALS | OPS_VEHICLE_SUMMARY | OPS_VEHICLE_ROUTES | OPS_DRIVER_USAGE | META_SKIPPED
    detected_label_tr: str
    header_row_index: int
    inferred_period_label: str | None
    inferred_fuel_hint: str | None
    row_count: int
    raw_headers: list[str]
    column_insights: list[ColumnMappingInsight]
    records: list[dict[str, Any]]


KIND_LABELS_TR: dict[str, str] = {
    "CNG_TRANSACTIONS": "CNG Günlük İkmal Kayıtları",
    "DIESEL_TRANSACTIONS": "Motorin Pompa İkmal Kayıtları",
    "FLEET_SUMMARY": "Filo Araç & Karne Özeti",
    "MONTHLY_TOTALS": "Aylık Yakıt Tüketim Özeti",
    "OPS_VEHICLE_SUMMARY": "Sefer & Yolcu Araç Özeti",
    "OPS_VEHICLE_ROUTES": "Araç Hat & Güzergâh Kırılımı",
    "OPS_DRIVER_USAGE": "Şoför Kullanım Özeti",
    "OPS_TRIP_LOGS": "Detaylı Sefer Kayıtları (Referans)",
    "META_SKIPPED": "Açıklama / Kontrol Sayfası (Atlandı)",
}


def _reheader_if_shifted(df: pd.DataFrame) -> tuple[pd.DataFrame, int, str | None]:
    """
    İlk satırda tarih aralığı veya başlık metni olup gerçek tablo başlıklarının
    alt satırlarda (ör. 2. satırda 'Plaka', 'Ortalama Kilometre') yer aldığı sayfaları otomatik düzeltir.
    """
    cols = [str(c) for c in df.columns]
    unnamed_ratio = sum(1 for c in cols if c.lower().startswith("unnamed:")) / max(1, len(cols))
    if unnamed_ratio < 0.4 or df.empty:
        return df, 0, None

    period_banner: str | None = None
    first_col = cols[0].strip()
    if first_col and not first_col.lower().startswith("unnamed:"):
        period_banner = first_col

    max_scan = min(6, len(df))
    for r_idx in range(max_scan):
        row_vals = [str(v).strip() if v == v and v is not None else "" for v in df.iloc[r_idx].tolist()]
        slugs = {_clean_slug(v) for v in row_vals if v}
        if slugs & {"plaka", "plaka_kaynak", "hat_id", "yakit"} and len(slugs) >= 2:
            new_cols = [v if v else f"unnamed_{i}" for i, v in enumerate(row_vals)]
            sub_df = df.iloc[r_idx + 1 :].copy()
            sub_df.columns = new_cols
            sub_df = sub_df.reset_index(drop=True)
            return sub_df, r_idx + 1, period_banner

    return df, 0, period_banner


def _classify_sheet(sheet_name: str, insights: list[ColumnMappingInsight]) -> tuple[str, str | None]:
    """Sayfa adı ve algılanan başlık kümesine göre sayfanın hangi modüle ait olduğunu sınıflandırır."""
    canon_set = {i.canonical_field for i in insights}
    slug_set = {i.normalized_key for i in insights}
    sname_slug = _clean_slug(sheet_name)

    if not insights or "plate_number" not in canon_set:
        return "META_SKIPPED", None

    # 1. Sefer / Hat / Şoför sayfaları
    if "sofor_adi_soyadi" in slug_set or "sofor" in sname_slug:
        return "OPS_DRIVER_USAGE", None

    if ("hat_uzunlugu_km" in slug_set or "arac_ve_hatlar" in sname_slug) and "sefer_12_gun" in slug_set:
        return "OPS_VEHICLE_ROUTES", None

    if "tahmini_sefer_km_273_gun" in slug_set or "gorev_yaptigi_hat_id_ler" in slug_set:
        return "OPS_VEHICLE_SUMMARY", None

    if (
        "sefer_acma_saati" in slug_set
        or "acma_saati_kaynak" in slug_set
        or "gozlem_gunu" in slug_set
    ):
        return "OPS_TRIP_LOGS", None

    # 2. Aylık yakıt toplamları
    if {"ocak", "subat", "mart"} <= slug_set:
        return "MONTHLY_TOTALS", None

    # 3. CNG Günlük Kayıtları (plaka + tarih + m³; sayaç km sonradan eksik gelse de kabul edilir)
    if "volume_m3" in canon_set and "refuel_date" in canon_set:
        return "CNG_TRANSACTIONS", "CNG"

    # 4. Motorin Pompa Alımları (plaka + tarih_saat veya tarih + litre)
    if "volume_liters" in canon_set and (
        "refuel_timestamp" in canon_set or "refuel_date" in canon_set
    ):
        return "DIESEL_TRANSACTIONS", "MOTORIN"

    # 5. Araç / Filo Özeti (İlk 20 Otobüs, Motorin İlk 50, CNG İlk 50, OTOBÜS 2. VERİLER)
    fuel_hint: str | None = None
    if "cng" in sname_slug or "total_cng_m3" in canon_set:
        fuel_hint = "CNG"
    elif "motorin" in sname_slug or "dizel" in sname_slug:
        fuel_hint = "MOTORIN"

    return "FLEET_SUMMARY", fuel_hint


def parse_workbook_bundles(file_name: str, content: bytes) -> list[ParsedSheetBundle]:
    """Excel (.xlsx/.xls) veya CSV dosyasındaki tüm sayfaları ve kolon eşleştirmelerini çözümler."""
    if not content:
        raise IngestionFileError("Yüklenen dosya boş.", code="EMPTY_FILE")

    lower_name = file_name.lower()
    bundles: list[ParsedSheetBundle] = []

    try:
        if lower_name.endswith(".xlsx") or lower_name.endswith(".xls"):
            sheets_dict = pd.read_excel(
                io.BytesIO(content), sheet_name=None, engine="openpyxl", dtype=str
            )
            for sh_name, raw_df in sheets_dict.items():
                sh_str = str(sh_name)
                clean_df, hdr_idx, period_banner = _reheader_if_shifted(raw_df)
                headers = [str(c) for c in clean_df.columns]
                insights = inspect_headers(headers)
                kind, fuel_hint = _classify_sheet(sh_str, insights)
                records: list[dict[str, Any]] = clean_df.to_dict(orient="records")  # type: ignore[assignment]
                bundles.append(
                    ParsedSheetBundle(
                        sheet_name=sh_str,
                        detected_kind=kind,
                        detected_label_tr=KIND_LABELS_TR.get(kind, kind),
                        header_row_index=hdr_idx,
                        inferred_period_label=period_banner,
                        inferred_fuel_hint=fuel_hint,
                        row_count=len(records),
                        raw_headers=[h for h in headers if not h.lower().startswith("unnamed:")],
                        column_insights=insights,
                        records=records,
                    )
                )
        elif lower_name.endswith(".csv"):
            text_decoded: str | None = None
            for enc in ("utf-8-sig", "utf-8", "cp1254", "iso-8859-9"):
                try:
                    text_decoded = content.decode(enc)
                    break
                except UnicodeDecodeError:
                    continue
            if text_decoded is None:
                raise IngestionFileError("Dosya karakter kodlaması çözümlenemedi.", code="ENCODING_ERROR")
            first_line = text_decoded.splitlines()[0] if text_decoded.splitlines() else ""
            sep = max((";", ",", "\t"), key=first_line.count)
            raw_df = pd.read_csv(io.StringIO(text_decoded), sep=sep, dtype=str)
            clean_df, hdr_idx, period_banner = _reheader_if_shifted(raw_df)
            headers = [str(c) for c in clean_df.columns]
            insights = inspect_headers(headers)
            kind, fuel_hint = _classify_sheet("CSV", insights)
            records = clean_df.to_dict(orient="records")  # type: ignore[assignment]
            bundles.append(
                ParsedSheetBundle(
                    sheet_name="CSV",
                    detected_kind=kind,
                    detected_label_tr=KIND_LABELS_TR.get(kind, kind),
                    header_row_index=hdr_idx,
                    inferred_period_label=period_banner,
                    inferred_fuel_hint=fuel_hint,
                    row_count=len(records),
                    raw_headers=[h for h in headers if not h.lower().startswith("unnamed:")],
                    column_insights=insights,
                    records=records,
                )
            )
        else:
            raise IngestionFileError(
                f"Desteklenmeyen dosya uzantısı: {file_name}. Yalnızca .csv ve .xlsx kabul edilir.",
                code="UNSUPPORTED_FORMAT",
            )
    except IngestionFileError:
        raise
    except Exception as exc:
        raise IngestionFileError(f"Dosya okunamadı: {exc}", code="CORRUPTED_FILE") from exc

    return bundles
