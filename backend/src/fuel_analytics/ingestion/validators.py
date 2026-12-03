from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from fuel_analytics.core.config import Settings
from fuel_analytics.domain.enums import FuelType, QuarantineSeverity
from fuel_analytics.ingestion.column_mapper import map_raw_row, normalize_plate


@dataclass(frozen=True, slots=True)
class QuarantineEntry:
    """Doğrulamadan geçemeyen veya izole edilen satırın karantina kaydı."""

    row_index: int
    plate_hint: str | None
    raw_row: dict[str, Any]
    error_code: str
    severity: QuarantineSeverity
    error_message_tr: str


def _infer_summary_fuel_type(mapped: dict[str, Any], extra: dict[str, Any]) -> str | None:
    """Özet tablolarda açıkça 'Yakıt Tipi' kolonu yoksa diğer kolonlardan veya plaka kodundan yakıt tipini çıkarır."""
    raw_ft = mapped.get("fuel_type") or extra.get("fuel_product_hint") or extra.get("urun")
    if raw_ft is not None and str(raw_ft).strip():
        return str(raw_ft).strip()

    tot_dsl = extra.get("toplam_motorin_l") or extra.get("total_diesel_liters")
    tot_cng = extra.get("toplam_cng_m3") or extra.get("total_cng_m3")
    try:
        if tot_cng is not None and float(tot_cng) > 0:
            return "CNG"
    except (TypeError, ValueError):
        pass
    try:
        if tot_dsl is not None and float(tot_dsl) > 0:
            return "MOTORIN"
    except (TypeError, ValueError):
        pass

    # 'İlk 20 Otobüs' tablosunda Toplam motorin (L) kolonu olup değeri 0 olan araçlar CNG filosudur
    if "toplam_motorin_l" in extra or "total_diesel_liters" in extra:
        return "CNG"

    plate = normalize_plate(mapped.get("plate_number"))
    if plate.startswith("M") and plate[1:].isdigit():
        return "MOTORIN"
    if (plate.startswith("K") or plate.startswith("C")) and plate[1:].isdigit():
        return "CNG"
    return None


class FleetSummaryRowSchema(BaseModel):
    """Araç envanter / karne özet satırı doğrulama şeması."""

    model_config = ConfigDict(extra="ignore")

    plate_number: str = Field(min_length=2, max_length=32)
    brand: str = Field(default="Bilinmiyor", min_length=1)
    model: str = Field(default="Standart")
    fuel_type: FuelType
    body_type: str = Field(default="Standart")
    manufacture_year: int | None = Field(default=None, ge=1990, le=2035)
    vehicle_age: int | None = Field(default=None, ge=0, le=45)
    garage_name: str = Field(default="Merkez Garaj", min_length=1)
    period_label: str = Field(default="Genel Dönem")
    active_hours: float | None = Field(default=None, ge=0.0, le=500000.0)
    reported_avg_km: float | None = Field(default=None, ge=0.0, le=5000000.0)
    avg_passengers: float | None = Field(default=None, ge=0.0, le=5000000.0)
    passenger_capacity: int | None = Field(default=None, ge=10, le=500)
    tank_capacity: float | None = Field(default=None, gt=10.0, le=5000.0)

    @field_validator("plate_number", mode="before")
    @classmethod
    def _clean_plate(cls, v: Any) -> str:
        norm = normalize_plate(v)
        if len(norm) < 2 or not any(ch.isdigit() for ch in norm):
            raise ValueError("Geçersiz plaka formatı.")
        return norm

    @field_validator("fuel_type", mode="before")
    @classmethod
    def _clean_fuel(cls, v: Any) -> FuelType:
        txt = str(v or "").strip().upper()
        if txt in {"CNG", "GAZ", "DOGALGAZ", "DOĞALGAZ", "M3", "M³"}:
            return FuelType.CNG
        if txt in {"DIESEL", "DIZEL", "DİZEL", "MOTORIN", "MOTORİN", "MAZOT", "L", "LITRE", "LİTRE"}:
            return FuelType.DIESEL
        raise ValueError(f"Tanımsız yakıt tipi: {v}")


class CngRawRowSchema(BaseModel):
    """Karsan (CNG) ikmal satırı doğrulama şeması."""

    model_config = ConfigDict(extra="ignore")

    plate_number: str = Field(min_length=2, max_length=32)
    refuel_date: date
    refuel_time_str: str | None = None
    garage_name: str = Field(default="Merkez Garaj", min_length=1)
    volume_m3: float
    odometer_km: float
    brand: str | None = None
    model: str | None = None
    manufacture_year: int | None = Field(default=None, ge=1990, le=2035)
    unit_price_tl: float | None = Field(default=None, gt=0.0)
    route_code: str | None = None

    @field_validator("plate_number", mode="before")
    @classmethod
    def _clean_plate(cls, v: Any) -> str:
        norm = normalize_plate(v)
        if len(norm) < 2 or not any(ch.isdigit() for ch in norm):
            raise ValueError("Geçersiz plaka formatı.")
        return norm

    @field_validator("refuel_date", mode="before")
    @classmethod
    def _parse_date(cls, v: Any) -> date:
        if isinstance(v, datetime):
            return v.date()
        if isinstance(v, date):
            return v
        txt = str(v or "").strip()
        for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%d/%m/%Y", "%Y/%m/%d"):
            try:
                return datetime.strptime(txt[:10], fmt).date()
            except ValueError:
                continue
        raise ValueError(f"Geçersiz tarih formatı: {v}")


class DieselRawRowSchema(BaseModel):
    """Mercedes-Benz (Motorin) ikmal satırı doğrulama şeması."""

    model_config = ConfigDict(extra="ignore")

    plate_number: str = Field(min_length=2, max_length=32)
    refuel_timestamp: datetime
    station_name: str = Field(default="Merkez İstasyon", min_length=1)
    volume_liters: float
    garage_name: str | None = None
    brand: str | None = None
    model: str | None = None
    manufacture_year: int | None = Field(default=None, ge=1990, le=2035)
    odometer_km: float | None = Field(default=None, ge=0.0)
    unit_price_tl: float | None = Field(default=None, gt=0.0)
    route_code: str | None = None

    @field_validator("plate_number", mode="before")
    @classmethod
    def _clean_plate(cls, v: Any) -> str:
        norm = normalize_plate(v)
        if len(norm) < 2 or not any(ch.isdigit() for ch in norm):
            raise ValueError("Geçersiz plaka formatı.")
        return norm

    @field_validator("refuel_timestamp", mode="before")
    @classmethod
    def _parse_ts(cls, v: Any) -> datetime:
        if isinstance(v, datetime):
            return v if v.tzinfo else v.replace(tzinfo=UTC)
        if isinstance(v, date):
            return datetime(v.year, v.month, v.day, tzinfo=UTC)
        txt = str(v or "").strip()
        for fmt in (
            "%Y-%m-%d %H:%M:%S",
            "%Y-%m-%dT%H:%M:%S",
            "%Y-%m-%d %H:%M",
            "%d.%m.%Y %H:%M:%S",
            "%d.%m.%Y %H:%M",
            "%d/%m/%Y %H:%M:%S",
            "%d/%m/%Y %H:%M",
        ):
            try:
                return datetime.strptime(txt, fmt).replace(tzinfo=UTC)
            except ValueError:
                continue
        try:
            dt = datetime.fromisoformat(txt)
            return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
        except ValueError as exc:
            raise ValueError(f"Geçersiz tarih-saat damgası: {v}") from exc


def compute_cng_fingerprint(row: CngRawRowSchema) -> str:
    payload = f"CNG|{row.plate_number}|{row.refuel_date.isoformat()}|{row.volume_m3:.3f}|{row.odometer_km:.1f}|{row.garage_name}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def compute_diesel_fingerprint(row: DieselRawRowSchema) -> str:
    payload = f"DIESEL|{row.plate_number}|{row.refuel_timestamp.isoformat()}|{row.volume_liters:.3f}|{row.station_name}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _safe_json_dict(raw: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in raw.items():
        if v != v:
            out[str(k)] = None
        elif isinstance(v, (datetime, date)):
            out[str(k)] = v.isoformat()
        else:
            out[str(k)] = v
    return out


def _is_summary_footer_row(raw: dict[str, Any]) -> bool:
    """Excel alt toplam ('Toplam', 'Genel Toplam', tamamen boş satır) satırlarını tespit eder."""
    non_empty = [str(v).strip() for v in raw.values() if v is not None and v == v and str(v).strip() != ""]
    if not non_empty:
        return True
    joined_upper = " | ".join(non_empty[:3]).upper()
    return any(tok in joined_upper for tok in ("GENEL TOPLAM", "TOPLAM", "ORTALAMA"))


def validate_cng_rows(
    raw_rows: list[dict[str, Any]], settings: Settings
) -> tuple[list[tuple[int, CngRawRowSchema, dict[str, Any]]], list[QuarantineEntry]]:
    """CNG satırlarını doğrular; şema veya fiziksel sınır dışı olanları karantinaya ayırır."""
    known = set(CngRawRowSchema.model_fields.keys())
    valid: list[tuple[int, CngRawRowSchema, dict[str, Any]]] = []
    quarantined: list[QuarantineEntry] = []

    for idx, raw in enumerate(raw_rows, start=1):
        if _is_summary_footer_row(raw):
            continue
        mapped, extra = map_raw_row(raw, known)
        plate_hint = normalize_plate(mapped.get("plate_number")) or None
        try:
            parsed = CngRawRowSchema.model_validate(mapped)
        except ValidationError as exc:
            quarantined.append(
                QuarantineEntry(
                    row_index=idx,
                    plate_hint=plate_hint,
                    raw_row=_safe_json_dict(raw),
                    error_code="SCHEMA_VALIDATION_ERROR",
                    severity=QuarantineSeverity.REJECTED,
                    error_message_tr=f"CNG şema doğrulama hatası: {exc.errors()[0]['msg']}",
                )
            )
            continue

        if parsed.volume_m3 <= 0 or parsed.volume_m3 > settings.max_single_cng_m3:
            quarantined.append(
                QuarantineEntry(
                    row_index=idx,
                    plate_hint=parsed.plate_number,
                    raw_row=_safe_json_dict(raw),
                    error_code="PHYSICAL_VOLUME_OUT_OF_BOUNDS",
                    severity=QuarantineSeverity.REJECTED,
                    error_message_tr=(
                        f"Fiziksel sınır dışı CNG miktarı ({parsed.volume_m3} m³). "
                        f"İzin verilen aralık: (0, {settings.max_single_cng_m3}] m³."
                    ),
                )
            )
            continue

        if parsed.odometer_km <= 0:
            quarantined.append(
                QuarantineEntry(
                    row_index=idx,
                    plate_hint=parsed.plate_number,
                    raw_row=_safe_json_dict(raw),
                    error_code="INVALID_ODOMETER_VALUE",
                    severity=QuarantineSeverity.REJECTED,
                    error_message_tr=f"Geçersiz veya negatif kilometre sayacı: {parsed.odometer_km}",
                )
            )
            continue

        valid.append((idx, parsed, extra))

    return valid, quarantined


def validate_diesel_rows(
    raw_rows: list[dict[str, Any]], settings: Settings
) -> tuple[list[tuple[int, DieselRawRowSchema, dict[str, Any]]], list[QuarantineEntry]]:
    """Motorin satırlarını doğrular; şema veya fiziksel sınır dışı olanları karantinaya ayırır."""
    known = set(DieselRawRowSchema.model_fields.keys())
    valid: list[tuple[int, DieselRawRowSchema, dict[str, Any]]] = []
    quarantined: list[QuarantineEntry] = []

    for idx, raw in enumerate(raw_rows, start=1):
        if _is_summary_footer_row(raw):
            continue
        mapped, extra = map_raw_row(raw, known)
        plate_hint = normalize_plate(mapped.get("plate_number")) or None
        try:
            parsed = DieselRawRowSchema.model_validate(mapped)
        except ValidationError as exc:
            quarantined.append(
                QuarantineEntry(
                    row_index=idx,
                    plate_hint=plate_hint,
                    raw_row=_safe_json_dict(raw),
                    error_code="SCHEMA_VALIDATION_ERROR",
                    severity=QuarantineSeverity.REJECTED,
                    error_message_tr=f"Motorin şema doğrulama hatası: {exc.errors()[0]['msg']}",
                )
            )
            continue

        if parsed.volume_liters <= 0 or parsed.volume_liters > settings.max_single_diesel_liters:
            quarantined.append(
                QuarantineEntry(
                    row_index=idx,
                    plate_hint=parsed.plate_number,
                    raw_row=_safe_json_dict(raw),
                    error_code="PHYSICAL_VOLUME_OUT_OF_BOUNDS",
                    severity=QuarantineSeverity.REJECTED,
                    error_message_tr=(
                        f"Fiziksel sınır dışı motorin miktarı ({parsed.volume_liters} L). "
                        f"İzin verilen aralık: (0, {settings.max_single_diesel_liters}] L."
                    ),
                )
            )
            continue

        valid.append((idx, parsed, extra))

    return valid, quarantined


def validate_fleet_summary_rows(
    raw_rows: list[dict[str, Any]],
    default_fuel_hint: str | None = None,
    default_period_hint: str | None = None,
) -> tuple[list[tuple[int, FleetSummaryRowSchema]], list[QuarantineEntry]]:
    """Karne özet satırlarını doğrular (yakıt tipi kolonu eksikse otomatik çıkarım yapar)."""
    known = set(FleetSummaryRowSchema.model_fields.keys())
    valid: list[tuple[int, FleetSummaryRowSchema]] = []
    quarantined: list[QuarantineEntry] = []

    for idx, raw in enumerate(raw_rows, start=1):
        if _is_summary_footer_row(raw):
            continue
        mapped, extra = map_raw_row(raw, known)
        # Excel alt toplam satırında Plaka boş ancak sayısal toplam doluysa atla
        if not mapped.get("plate_number") and any(
            k in extra for k in ("toplam_motorin_l", "toplam_cng_m3", "9_aylik_yakit_miktari")
        ):
            continue

        if not mapped.get("fuel_type"):
            inferred_ft = _infer_summary_fuel_type(mapped, extra) or default_fuel_hint
            if inferred_ft:
                mapped["fuel_type"] = inferred_ft

        if not mapped.get("period_label") and default_period_hint:
            mapped["period_label"] = default_period_hint

        plate_hint = normalize_plate(mapped.get("plate_number")) or None
        try:
            parsed = FleetSummaryRowSchema.model_validate(mapped)
            valid.append((idx, parsed))
        except ValidationError as exc:
            quarantined.append(
                QuarantineEntry(
                    row_index=idx,
                    plate_hint=plate_hint,
                    raw_row=_safe_json_dict(raw),
                    error_code="SUMMARY_SCHEMA_ERROR",
                    severity=QuarantineSeverity.REJECTED,
                    error_message_tr=f"Filo karne satırı doğrulama hatası: {exc.errors()[0]['msg']}",
                )
            )

    return valid, quarantined
