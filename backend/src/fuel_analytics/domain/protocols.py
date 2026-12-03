from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable

import pandas as pd

from fuel_analytics.domain.enums import AnomalySeverity, FuelType


@dataclass(frozen=True, slots=True)
class ShapContribution:
    """Tek bir özniteliğin anomali risk skoruna yaptığı yönlü katkı."""

    feature_key: str
    feature_label_tr: str
    feature_value: float
    shap_delta: float


@dataclass(frozen=True, slots=True)
class AnomalyRecordDTO:
    """Motorların ürettiği standartlaştırılmış anomali ve XAI veri transfer nesnesi."""

    engine_type: FuelType
    transaction_id: int
    vehicle_id: int
    plate_number: str
    triggered_rules: list[str]
    statistical_metric: float
    ml_risk_score: float
    severity: AnomalySeverity
    shap_contributions: list[ShapContribution]
    explanation_tr: str
    estimated_excess_fuel: float
    metadata: dict[str, Any] = field(default_factory=dict)


@runtime_checkable
class FeatureEnricherProtocol(Protocol):
    """
    Gelecekte eklenecek kolonlar (Motorin km, Hat/Güzergah eğimi, Birim Fiyat TL,
    Tank Kapasitesi, Aktif Saat vb.) için tak-çalıştır öznitelik zenginleştirici arayüzü.
    Çekirdek motor kodunu değiştirmeden boru hattına (pipeline) eklenir.
    """

    @property
    def name(self) -> str: ...

    @property
    def supported_fuel_type(self) -> FuelType: ...

    def is_applicable(self, df: pd.DataFrame) -> bool:
        """İlgili opsiyonel kolon(lar) veri setinde mevcutsa True döner."""
        ...

    def enrich(self, df: pd.DataFrame) -> tuple[pd.DataFrame, list[str]]:
        """DataFrame'e yeni türetilmiş öznitelikler ekler ve eklenen kolon adlarını döner."""
        ...


@runtime_checkable
class AnomalyEngineProtocol(Protocol):
    """CNG ve Motorin anomali motorlarının bağımsız uyguladığı kontrat."""

    @property
    def fuel_type(self) -> FuelType: ...

    def register_enricher(self, enricher: FeatureEnricherProtocol) -> None: ...

    def analyze_dataframe(self, df: pd.DataFrame) -> list[AnomalyRecordDTO]: ...
