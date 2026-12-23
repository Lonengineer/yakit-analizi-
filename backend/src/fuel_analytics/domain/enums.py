from __future__ import annotations

from enum import StrEnum


class FuelType(StrEnum):
    """Birbirinden kesin olarak izole edilen yakıt ve filo tipleri."""

    CNG = "CNG"
    DIESEL = "DIESEL"


class SourceFileType(StrEnum):
    """İçeri alınan veri kaynağı türleri."""

    FLEET_SUMMARY = "FLEET_SUMMARY"
    CNG_TRANSACTIONS = "CNG_TRANSACTIONS"
    DIESEL_TRANSACTIONS = "DIESEL_TRANSACTIONS"
    OPERATIONS_TELEMETRY = "OPERATIONS_TELEMETRY"
    AUTO_WORKBOOK = "AUTO_WORKBOOK"


class IngestionStatus(StrEnum):
    """Parti (batch) işleme durumları."""

    COMPLETED = "COMPLETED"
    COMPLETED_WITH_WARNINGS = "COMPLETED_WITH_WARNINGS"
    DUPLICATE_SKIPPED = "DUPLICATE_SKIPPED"
    FAILED = "FAILED"


class OdometerStatus(StrEnum):
    """Karsan (CNG) kilometre sayacı monotonluk ve fiziksel doğrulama durumları."""

    INITIAL = "INITIAL"
    VALID = "VALID"
    ROLLBACK = "ROLLBACK"
    IMPOSSIBLE_JUMP = "IMPOSSIBLE_JUMP"
    ZERO_DISTANCE = "ZERO_DISTANCE"
    SHORT_DISTANCE = "SHORT_DISTANCE"
    MISSING_ODOMETER = "MISSING_ODOMETER"
    IMPOSSIBLE_CONSUMPTION = "IMPOSSIBLE_CONSUMPTION"


class QuarantineSeverity(StrEnum):
    """Karantinaya alınan kayıtların ciddiyet derecesi."""

    REJECTED = "REJECTED"
    ISOLATED_WARNING = "ISOLATED_WARNING"


class AnomalySeverity(StrEnum):
    """Tespit edilen yakıt anomalilerinin risk sınıflandırması."""

    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class BenfordConformity(StrEnum):
    """Nigrini MAD ve Ki-Kare ölçütlerine göre adli rakam uygunluk düzeyi."""

    CLOSE_CONFORMITY = "CLOSE_CONFORMITY"
    ACCEPTABLE_CONFORMITY = "ACCEPTABLE_CONFORMITY"
    MARGINALLY_ACCEPTABLE = "MARGINALLY_ACCEPTABLE"
    NONCONFORMITY_SUSPICIOUS = "NONCONFORMITY_SUSPICIOUS"
    INSUFFICIENT_DATA = "INSUFFICIENT_DATA"
