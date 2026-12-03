from __future__ import annotations


class FuelAnalyticsError(Exception):
    """Tüm uygulama hatalarının taban sınıfı."""

    def __init__(self, message: str, code: str = "INTERNAL_ERROR") -> None:
        super().__init__(message)
        self.message = message
        self.code = code


class IngestionFileError(FuelAnalyticsError):
    """Okunamayan, bozuk veya şema dışı dosya hatası."""

    def __init__(self, message: str, code: str = "INGESTION_FILE_ERROR") -> None:
        super().__init__(message=message, code=code)


class FuelEngineIsolationError(FuelAnalyticsError):
    """CNG ve Motorin motorları arasında yakıt tipi karışmasını önleyen güvenlik hatası."""

    def __init__(self, message: str) -> None:
        super().__init__(message=message, code="FUEL_ENGINE_ISOLATION_VIOLATION")


class EntityNotFoundError(FuelAnalyticsError):
    """Aranan araç, parti veya kayıt bulunamadığında fırlatılır."""

    def __init__(self, message: str) -> None:
        super().__init__(message=message, code="ENTITY_NOT_FOUND")
