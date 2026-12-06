from __future__ import annotations

import sys
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_database_url() -> str:
    """Dondurulmuş (.exe) kurulumda kullanıcıya özel veri dizinini, geliştirme modunda depo kökünü kullanır."""
    if getattr(sys, "frozen", False):
        data_dir = Path.home() / "AppData" / "Roaming" / "BelediyeFiloYakitAnalizi" / "data"
        data_dir.mkdir(parents=True, exist_ok=True)
        return f"sqlite+aiosqlite:///{(data_dir / 'fuel_analytics.db').as_posix()}"
    parents = Path(__file__).resolve().parents
    base = parents[3] if len(parents) > 3 else Path.cwd()
    return f"sqlite+aiosqlite:///{(base / 'fuel_analytics.db').as_posix()}"


class Settings(BaseSettings):
    """Uygulama genel yapılandırma ayarları (ortam değişkenleri ile ezilebilir)."""

    model_config = SettingsConfigDict(
        env_prefix="FUEL_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Belediye Filo Yakıt Analizi ve Karar Destek Sistemi"
    environment: str = Field(default="development")
    debug: bool = Field(default=False)
    desktop_token: str | None = Field(default=None)

    # Varsayılan yerel yüksek performanslı SQLite (WAL modu) - üretimde asyncpg Postgres URL
    database_url: str = Field(default_factory=_default_database_url)

    # Yüksek ölçeklenebilir toplu alım (batch/chunk) parametreleri
    ingestion_batch_size: int = Field(default=2000, ge=100, le=50000)
    max_daily_km_limit: float = Field(default=1500.0, gt=100.0)
    max_single_cng_m3: float = Field(default=450.0, gt=10.0)
    max_single_diesel_liters: float = Field(default=600.0, gt=10.0)

    # CNG (Karsan) analitik eşikleri
    cng_spc_sigma_multiplier: float = Field(default=3.0, gt=1.0)
    cng_ewma_alpha: float = Field(default=0.30, gt=0.01, lt=1.0)
    cng_ewma_drift_ratio_threshold: float = Field(default=1.12, gt=1.01)

    # Motorin (Mercedes-Benz) analitik eşikleri
    diesel_min_full_tank_interval_hours: float = Field(default=6.0, gt=0.5)
    diesel_heavy_refuel_liters_threshold: float = Field(default=150.0, gt=20.0)
    diesel_night_start_hour: int = Field(default=0, ge=0, le=23)
    diesel_night_end_hour: int = Field(default=5, ge=0, le=23)

    # Isolation Forest hiperparametreleri
    iforest_contamination: float = Field(default=0.08, gt=0.001, lt=0.5)
    iforest_n_estimators: int = Field(default=150, ge=50, le=500)
    random_seed: int = Field(default=42)


def get_settings() -> Settings:
    """Yapılandırma nesnesini döndürür."""
    return Settings()
