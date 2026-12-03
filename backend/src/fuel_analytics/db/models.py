from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from fuel_analytics.db.base import Base


def _utc_now() -> datetime:
    return datetime.now(UTC)


class IngestionBatch(Base):
    """Dosya bazlı idempotent veri alım partisi kaydı."""

    __tablename__ = "ingestion_batches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    file_sha256: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(40), nullable=False)
    total_rows: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    valid_rows: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    quarantined_rows: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duplicate_rows_skipped: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_ms: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )


class Vehicle(Base):
    """Tekilleştirilmiş ana araç envanteri (20 otobüsten 10.000+ otobüse ölçeklenebilir)."""

    __tablename__ = "vehicles"
    __table_args__ = (
        Index("ix_vehicles_fuel_garage", "fuel_type", "current_garage"),
        Index("ix_vehicles_fuel_quality", "fuel_type", "data_quality_score"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    plate_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    brand: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(64), default="Standart", nullable=False)
    fuel_type: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    body_type: Mapped[str] = mapped_column(String(32), default="Standart", nullable=False)
    manufacture_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    current_garage: Mapped[str] = mapped_column(String(64), default="Merkez Garaj", nullable=False)
    passenger_capacity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    tank_capacity: Mapped[float | None] = mapped_column(Float, nullable=True)
    data_quality_score: Mapped[float] = mapped_column(Float, default=100.0, nullable=False)
    quality_metrics_json: Mapped[dict[str, Any]] = mapped_column(
        JSON, default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )

    cng_transactions: Mapped[list[CngTransaction]] = relationship(
        back_populates="vehicle", cascade="all, delete-orphan"
    )
    diesel_transactions: Mapped[list[DieselTransaction]] = relationship(
        back_populates="vehicle", cascade="all, delete-orphan"
    )


class VehicleReconciliationLog(Base):
    """22 satırlık karne verisini ve mükerrer plaka mutabakat kararını kayıpsız saklar."""

    __tablename__ = "vehicle_reconciliation_logs"
    __table_args__ = (Index("ix_recon_vehicle_batch", "vehicle_id", "batch_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    batch_id: Mapped[int] = mapped_column(
        ForeignKey("ingestion_batches.id", ondelete="CASCADE"), nullable=False
    )
    vehicle_id: Mapped[int] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    plate_number: Mapped[str] = mapped_column(String(32), nullable=False)
    garage_name: Mapped[str] = mapped_column(String(64), nullable=False)
    period_label: Mapped[str] = mapped_column(String(64), default="Genel Dönem", nullable=False)
    active_hours: Mapped[float | None] = mapped_column(Float, nullable=True)
    reported_avg_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_passengers: Mapped[float | None] = mapped_column(Float, nullable=True)
    is_duplicate_plate: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    resolution_action: Mapped[str] = mapped_column(String(64), default="PRIMARY_RECORD", nullable=False)
    resolution_note_tr: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )


class QuarantineRecord(Base):
    """Bozuk, eksik veya fiziksel sınır dışı satırların izole edildiği karantina tablosu."""

    __tablename__ = "quarantine_records"
    __table_args__ = (
        Index("ix_quarantine_batch_severity", "batch_id", "severity"),
        Index("ix_quarantine_source_code", "source_type", "error_code"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    batch_id: Mapped[int] = mapped_column(
        ForeignKey("ingestion_batches.id", ondelete="CASCADE"), nullable=False
    )
    source_type: Mapped[str] = mapped_column(String(40), nullable=False)
    row_index: Mapped[int] = mapped_column(Integer, nullable=False)
    plate_hint: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    raw_row_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    error_code: Mapped[str] = mapped_column(String(64), nullable=False)
    severity: Mapped[str] = mapped_column(String(32), nullable=False)
    error_message_tr: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )


class CngTransaction(Base):
    """Karsan (CNG) sayaç odaklı ikmal kayıtları."""

    __tablename__ = "cng_transactions"
    __table_args__ = (
        Index("ix_cng_tx_vehicle_date", "vehicle_id", "refuel_date", "id"),
        Index("ix_cng_tx_garage_date", "garage_name", "refuel_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    batch_id: Mapped[int] = mapped_column(
        ForeignKey("ingestion_batches.id", ondelete="CASCADE"), nullable=False, index=True
    )
    vehicle_id: Mapped[int] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    row_fingerprint: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    refuel_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    refuel_time_str: Mapped[str | None] = mapped_column(String(16), nullable=True)
    garage_name: Mapped[str] = mapped_column(String(64), nullable=False)
    volume_m3: Mapped[float] = mapped_column(Float, nullable=False)
    odometer_km: Mapped[float] = mapped_column(Float, nullable=False)
    prev_valid_odometer_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    delta_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    consumption_m3_per_100km: Mapped[float | None] = mapped_column(Float, nullable=True)
    odometer_status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    median_imputed_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Gelecek veriler için tak-çalıştır opsiyonel alanlar
    unit_price_tl: Mapped[float | None] = mapped_column(Float, nullable=True)
    route_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    extra_attrs_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)

    vehicle: Mapped[Vehicle] = relationship(back_populates="cng_transactions")


class DieselTransaction(Base):
    """Mercedes-Benz (Motorin) zaman damgası odaklı ikmal kayıtları."""

    __tablename__ = "diesel_transactions"
    __table_args__ = (
        Index("ix_diesel_tx_vehicle_ts", "vehicle_id", "refuel_timestamp", "id"),
        Index("ix_diesel_tx_station_hour", "station_name", "hour_of_day"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    batch_id: Mapped[int] = mapped_column(
        ForeignKey("ingestion_batches.id", ondelete="CASCADE"), nullable=False, index=True
    )
    vehicle_id: Mapped[int] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    row_fingerprint: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    refuel_timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    station_name: Mapped[str] = mapped_column(String(64), nullable=False)
    volume_liters: Mapped[float] = mapped_column(Float, nullable=False)
    prev_refuel_timestamp: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    delta_hours: Mapped[float | None] = mapped_column(Float, nullable=True)
    hour_of_day: Mapped[int] = mapped_column(Integer, nullable=False)
    is_night_refuel: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    # Gelecek veriler için tak-çalıştır opsiyonel alanlar (ör. Telemetri Km)
    odometer_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit_price_tl: Mapped[float | None] = mapped_column(Float, nullable=True)
    route_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    extra_attrs_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)

    vehicle: Mapped[Vehicle] = relationship(back_populates="diesel_transactions")


class AnomalyDetection(Base):
    """CNG ve Motorin motorlarının ayrıştırılmış olarak ürettiği anomali ve XAI kayıtları."""

    __tablename__ = "anomaly_detections"
    __table_args__ = (
        Index("ix_anomaly_engine_sev_risk", "engine_type", "severity", "ml_risk_score"),
        Index("ix_anomaly_vehicle_engine", "vehicle_id", "engine_type"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    analysis_run_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    engine_type: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    vehicle_id: Mapped[int] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    plate_number: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    cng_tx_id: Mapped[int | None] = mapped_column(
        ForeignKey("cng_transactions.id", ondelete="CASCADE"), nullable=True
    )
    diesel_tx_id: Mapped[int | None] = mapped_column(
        ForeignKey("diesel_transactions.id", ondelete="CASCADE"), nullable=True
    )
    triggered_rules_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    statistical_metric: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    ml_risk_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False, index=True)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    shap_values_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, default=list, nullable=False
    )
    explanation_tr: Mapped[str] = mapped_column(Text, nullable=False)
    estimated_excess_fuel: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    context_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    detected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )


class ForensicBenfordReport(Base):
    """Benford Yasası ve Ki-Kare / MAD adli rakam denetim raporu."""

    __tablename__ = "forensic_benford_reports"
    __table_args__ = (Index("ix_benford_run_fuel_scope", "analysis_run_id", "fuel_type", "scope_type"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    analysis_run_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    fuel_type: Mapped[str] = mapped_column(String(16), nullable=False)
    scope_type: Mapped[str] = mapped_column(String(24), nullable=False)
    scope_name: Mapped[str] = mapped_column(String(64), nullable=False)
    sample_size: Mapped[int] = mapped_column(Integer, nullable=False)
    observed_freq_json: Mapped[dict[str, float]] = mapped_column(JSON, nullable=False)
    expected_freq_json: Mapped[dict[str, float]] = mapped_column(JSON, nullable=False)
    observed_counts_json: Mapped[dict[str, int]] = mapped_column(JSON, nullable=False)
    chi2_stat: Mapped[float] = mapped_column(Float, nullable=False)
    p_value: Mapped[float] = mapped_column(Float, nullable=False)
    mad_value: Mapped[float] = mapped_column(Float, nullable=False)
    conformity_status: Mapped[str] = mapped_column(String(40), nullable=False)
    is_manipulated_suspect: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    report_tr: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )


class VehicleOperationalProfile(Base):
    """Sefer, yolcu, hat, şoför ve aylık yakıt özetlerini araç bazında birleştiren 360° profil."""

    __tablename__ = "vehicle_operational_profiles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    vehicle_id: Mapped[int] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), unique=True, nullable=False, index=True
    )
    plate_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    route_codes_csv: Mapped[str] = mapped_column(Text, default="", nullable=False)
    distinct_routes_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    distinct_drivers_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    trips_12d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    passengers_12d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    trip_km_12d: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    trip_minutes_12d: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    active_days_12d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    est_trips_9m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    est_passengers_9m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    est_km_9m: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    est_minutes_9m: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    nine_month_fuel_volume: Mapped[float | None] = mapped_column(Float, nullable=True)
    zero_min_trips: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    zero_km_trips: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    empty_driver_trips: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    stations_visited: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    latest_odometer_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    monthly_fuel_json: Mapped[dict[str, float]] = mapped_column(JSON, default=dict, nullable=False)
    extra_profile_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )


class VehicleRouteSummary(Base):
    """Otobüslerin görev yaptığı hat bazlı sefer, yolcu ve mesafe kırılımı."""

    __tablename__ = "vehicle_route_summaries"
    __table_args__ = (Index("ix_vroute_vehicle_route", "vehicle_id", "route_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    vehicle_id: Mapped[int] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    plate_number: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    route_no: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    route_id: Mapped[str] = mapped_column(String(32), nullable=False)
    route_length_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    trips_12d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    passengers_12d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    trip_km_12d: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    est_passengers_9m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    est_km_9m: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    distinct_drivers_12d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    zero_km_trips: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    data_note: Mapped[str] = mapped_column(Text, default="", nullable=False)


class VehicleDriverSummary(Base):
    """Otobüsü kullanan şoförlerin sefer, yolcu ve aktif gün kırılımı."""

    __tablename__ = "vehicle_driver_summaries"
    __table_args__ = (Index("ix_vdriver_vehicle_code", "vehicle_id", "driver_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    vehicle_id: Mapped[int] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    plate_number: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    driver_code: Mapped[str] = mapped_column(String(64), nullable=False)
    routes_csv: Mapped[str] = mapped_column(Text, default="", nullable=False)
    trips_12d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    passengers_12d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    trip_km_12d: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    active_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    first_seen: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    last_seen: Mapped[str] = mapped_column(String(32), default="", nullable=False)
