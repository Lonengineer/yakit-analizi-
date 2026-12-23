from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from fuel_analytics.domain.enums import FuelType, SourceFileType


class PaginatedResponse[T](BaseModel):
    """Yüz binlerce kayıtta arayüz donmasını önleyen sunucu taraflı sayfalama zarfı."""

    items: list[T]
    total: int
    limit: int
    offset: int
    has_more: bool


class OverviewKpiResponse(BaseModel):
    total_vehicles: int
    cng_vehicles: int
    diesel_vehicles: int
    cng_transactions: int
    diesel_transactions: int
    avg_data_quality_score: float
    quarantined_total: int
    quarantined_rejected: int
    quarantined_isolated_warnings: int
    duplicate_plates_reconciled: int
    cng_anomalies_count: int
    diesel_anomalies_count: int
    critical_anomalies_count: int
    benford_suspect_count: int
    estimated_excess_cng_m3: float
    estimated_excess_diesel_liters: float
    min_data_date: str | None = None
    max_data_date: str | None = None
    active_start_date: str | None = None
    active_end_date: str | None = None


class SeedDatasetRequest(BaseModel):
    bus_count: int = Field(default=20, ge=4, le=5000)
    records_per_bus: int | None = Field(default=None, ge=10, le=500)
    reset_existing: bool = Field(default=True)
    run_analysis: bool = Field(default=True)


class SeedDatasetResponse(BaseModel):
    description: str
    total_vehicles: int
    cng_valid_rows: int
    diesel_valid_rows: int
    quarantined_rows: int
    cng_anomalies_found: int
    diesel_anomalies_found: int
    total_duration_ms: float


class IngestionResponseSchema(BaseModel):
    batch_id: int
    file_name: str
    source_type: SourceFileType
    status: str
    total_rows: int
    valid_rows: int
    quarantined_rows: int
    duplicate_rows_skipped: int
    duration_ms: float


class DiffSampleSchema(BaseModel):
    action: str
    key_label: str
    summary_tr: str


class SheetDetectionSchema(BaseModel):
    sheet_name: str
    detected_kind: str
    detected_label_tr: str
    row_count: int
    header_row_index: int
    processed: bool


class ColumnMappingSchema(BaseModel):
    raw_header: str
    normalized_key: str
    canonical_field: str
    canonical_label_tr: str
    match_type: str
    confidence: float


class SmartImportReportSchema(BaseModel):
    file_name: str
    source_type: SourceFileType
    dry_run: bool
    total_rows_in_file: int
    in_file_duplicates_collapsed: int
    inserted_count: int
    updated_count: int
    unchanged_skipped_count: int
    quarantined_count: int
    duration_ms: float
    samples: list[DiffSampleSchema]
    sheets_detected: list[SheetDetectionSchema] = Field(default_factory=list)
    column_mappings: list[ColumnMappingSchema] = Field(default_factory=list)
    new_extra_columns: list[str] = Field(default_factory=list)
    inactive_empty_count: int = 0
    missing_odometer_preserved_count: int = 0
    rejected_quarantine_count: int = 0
    isolated_warning_count: int = 0
    row_accounting_balanced: bool = True
    quarantine_breakdown: dict[str, int] = Field(default_factory=dict)


class AnalysisSummarySchema(BaseModel):
    analysis_run_id: str
    cng_transactions_analyzed: int
    diesel_transactions_analyzed: int
    cng_anomalies_found: int
    diesel_anomalies_found: int
    benford_reports_generated: int
    benford_suspect_scopes: int
    duration_ms: float


class VehicleSchema(BaseModel):
    id: int
    plate_number: str
    brand: str
    model: str
    fuel_type: FuelType
    body_type: str
    manufacture_year: int | None
    current_garage: str
    passenger_capacity: int | None
    data_quality_score: float
    quality_metrics: dict[str, Any]


class QuarantineItemSchema(BaseModel):
    id: int
    batch_id: int
    source_type: str
    row_index: int
    plate_hint: str | None
    error_code: str
    severity: str
    error_message_tr: str
    raw_row: dict[str, Any]
    created_at: datetime


class ReconciliationItemSchema(BaseModel):
    id: int
    plate_number: str
    garage_name: str
    period_label: str
    active_hours: float | None
    reported_avg_km: float | None
    avg_passengers: float | None
    is_duplicate_plate: bool
    resolution_action: str
    resolution_note_tr: str


class ShapItemSchema(BaseModel):
    feature_key: str
    feature_label_tr: str
    feature_value: float
    shap_delta: float


class AnomalyItemSchema(BaseModel):
    id: int
    engine_type: FuelType
    vehicle_id: int
    plate_number: str
    triggered_rules: list[str]
    consensus_count: int
    statistical_metric: float
    ml_risk_score: float
    severity: str
    shap_values: list[ShapItemSchema]
    explanation_tr: str
    estimated_excess_fuel: float
    context: dict[str, Any]
    detected_at: datetime


class SpcPointSchema(BaseModel):
    tx_id: int
    refuel_date: str
    odometer_km: float
    delta_km: float | None
    volume_m3: float
    consumption_m3_per_100km: float | None
    ewma_value: float | None
    cusum_value: float | None
    odometer_status: str
    anomaly_id: int | None = None
    anomaly_severity: str | None = None
    triggered_rules: list[str] = Field(default_factory=list)
    point_callout_tr: str | None = None
    plain_reason_tr: str | None = None


class VehicleSpcSeriesResponse(BaseModel):
    vehicle_id: int
    plate_number: str
    garage_name: str
    baseline_mean: float
    spc_warning_ucl: float
    spc_ucl: float
    cusum_ucl: float
    points: list[SpcPointSchema]


class DieselTimelinePointSchema(BaseModel):
    tx_id: int
    refuel_timestamp: str
    short_label: str
    station_name: str
    volume_liters: float
    delta_hours: float | None
    ewma_liters: float
    hour_of_day: int
    is_night_refuel: bool
    anomaly_id: int | None = None
    anomaly_severity: str | None = None
    triggered_rules: list[str] = Field(default_factory=list)
    point_callout_tr: str | None = None
    plain_reason_tr: str | None = None


class VehicleDieselTimelineResponse(BaseModel):
    vehicle_id: int
    plate_number: str
    garage_name: str
    median_liters: float
    median_interval_hours: float
    min_safe_interval_hours: float
    points: list[DieselTimelinePointSchema]


class VehicleWorkbenchRankSchema(BaseModel):
    vehicle_id: int
    plate_number: str
    garage_name: str
    manufacture_year: int | None
    tx_count: int
    primary_metric_value: float
    anomaly_count: int
    max_risk_score: float
    excess_fuel: float
    inspection_status: str  # INSPECTION_RECOMMENDED | WATCHLIST | NORMAL
    consensus_score_pct: float
    distinct_algorithms: list[str]
    recommended_action_tr: str
    inspection_reasons_tr: list[str]


class AnomalyWorkbenchSummaryResponse(BaseModel):
    fuel_type: FuelType
    scope_mode: str
    selected_vehicle_count: int
    total_fleet_count: int
    total_transactions: int
    total_fuel_volume: float
    anomaly_count: int
    inspection_recommended_vehicle_count: int
    watchlist_vehicle_count: int
    multi_model_consensus_count: int
    total_excess_fuel: float
    detector_counts: dict[str, int]
    vehicle_rankings: list[VehicleWorkbenchRankSchema]


class BenfordReportSchema(BaseModel):
    id: int
    fuel_type: str
    scope_type: str
    scope_name: str
    sample_size: int
    observed_freq: dict[str, float]
    expected_freq: dict[str, float]
    observed_counts: dict[str, int]
    chi2_stat: float
    p_value: float
    mad_value: float
    conformity_status: str
    is_manipulated_suspect: bool
    report_tr: str


class StationHourCellSchema(BaseModel):
    station_name: str
    hour_of_day: int
    tx_count: int
    total_liters: float


class FleetCommandVehicleSchema(BaseModel):
    vehicle_id: int
    plate_number: str
    brand: str
    model: str
    fuel_type: FuelType
    body_type: str
    manufacture_year: int | None
    vehicle_age: int | None
    current_garage: str
    passenger_capacity: int | None
    data_quality_score: float
    tx_count: int
    total_fuel_volume: float
    fuel_unit: str
    avg_primary_metric: float
    latest_odometer_km: float | None
    last_refuel_label: str | None
    stations_visited: str
    anomaly_count: int
    critical_count: int
    excess_fuel: float
    consensus_score_pct: float
    inspection_status: str  # INSPECTION_RECOMMENDED | WATCHLIST | NORMAL
    distinct_algorithms: list[str]
    recommended_action_tr: str
    distinct_routes_count: int
    distinct_drivers_count: int
    trips_12d: int
    est_km_9m: float
    est_passengers_9m: int
    route_codes_csv: str
    fuel_per_100km_operational: float | None


class FleetCommandCenterResponse(BaseModel):
    total_vehicles: int
    cng_vehicles: int
    diesel_vehicles: int
    inspection_recommended_count: int
    watchlist_count: int
    normal_count: int
    total_cng_volume_m3: float
    total_diesel_volume_liters: float
    total_est_passengers_9m: int
    total_est_km_9m: float
    garages: list[str]
    items: list[FleetCommandVehicleSchema]


class MonthlyFuelPointSchema(BaseModel):
    month_label: str
    volume: float


class VehicleRouteItemSchema(BaseModel):
    route_no: str
    route_id: str
    route_length_km: float | None
    trips_12d: int
    passengers_12d: int
    trip_km_12d: float
    est_passengers_9m: int
    est_km_9m: float
    distinct_drivers_12d: int
    zero_km_trips: int
    data_note: str


class VehicleDriverItemSchema(BaseModel):
    driver_code: str
    routes_csv: str
    trips_12d: int
    passengers_12d: int
    trip_km_12d: float
    active_days: int
    first_seen: str
    last_seen: str


class RecentRefuelItemSchema(BaseModel):
    tx_id: int
    timestamp_label: str
    location_name: str
    volume: float
    unit: str
    odometer_km: float | None
    metric_label: str


class Vehicle360DossierResponse(BaseModel):
    vehicle: FleetCommandVehicleSchema
    inspection_reasons_tr: list[str]
    monthly_fuel: list[MonthlyFuelPointSchema]
    routes: list[VehicleRouteItemSchema]
    drivers: list[VehicleDriverItemSchema]
    recent_refuels: list[RecentRefuelItemSchema]
    extra_attributes: dict[str, Any]


class WorkspaceExcelFileSchema(BaseModel):
    file_name: str
    size_kb: float
    sheet_names: list[str]


class CarbonImpactSchema(BaseModel):
    cng_co2e_kg: float
    diesel_co2e_kg: float
    total_co2e_kg: float
    total_co2e_tons: float
    cng_factor_kg_per_m3: float
    diesel_factor_kg_per_l: float


class PeerBenchmarkFindingSchema(BaseModel):
    vehicle_id: int
    plate_number: str
    fuel_type: str
    cohort_label: str
    garage_name: str
    tx_count: int
    vehicle_median_metric: float
    cohort_median_metric: float
    metric_unit: str
    excess_pct_over_peers: float
    shrunk_robust_z: float
    estimated_excess_volume: float
    volume_unit: str
    has_self_spc_anomaly: bool
    plain_summary_tr: str


class TankEnvelopeFindingSchema(BaseModel):
    tx_id: int
    vehicle_id: int
    plate_number: str
    fuel_type: str
    timestamp_label: str
    location_name: str
    finding_kind: str
    observed_volume: float
    reference_envelope: float
    volume_unit: str
    delta_minutes: float | None
    plain_summary_tr: str


class SeasonalWavePointSchema(BaseModel):
    period_label: str
    fuel_type: str
    active_vehicle_count: int
    fleet_median_metric: float
    baseline_fleet_metric: float
    wave_pct: float
    interpretation_tr: str


class VehicleActionAttributionSchema(BaseModel):
    vehicle_id: int
    plate_number: str
    fuel_type: str
    garage_name: str
    attribution_category: str
    attribution_label_tr: str
    confidence_note_tr: str
    primary_evidence_tr: str
    recommended_unit_tr: str
    estimated_excess_fuel: float
    fuel_unit: str
    fleet_wave_pct: float | None = None
    vehicle_net_excess_pct: float | None = None


class PassengerEfficiencySummarySchema(BaseModel):
    passenger_data_available: bool
    vehicles_with_passenger_data: int
    total_estimated_passengers: int
    cng_m3_per_1000_passengers: float | None = None
    diesel_liters_per_1000_passengers: float | None = None
    note_tr: str


class ExecutiveIntelligenceResponse(BaseModel):
    telemetry_coverage: str  # FULL_OPERATIONAL | FUEL_ONLY
    seasonal_adjustment_available: bool
    carbon_impact: CarbonImpactSchema
    passenger_efficiency: PassengerEfficiencySummarySchema
    chronic_peer_outliers: list[PeerBenchmarkFindingSchema]
    tank_envelope_findings: list[TankEnvelopeFindingSchema]
    seasonal_waves: list[SeasonalWavePointSchema]
    action_attributions: list[VehicleActionAttributionSchema]


class IngestionBatchHistorySchema(BaseModel):
    id: int
    file_name: str
    source_type: str
    status: str
    total_rows: int
    valid_rows: int
    quarantined_rows: int
    duplicate_rows_skipped: int
    duration_ms: float
    ingested_at: datetime


class StorageInfoSchema(BaseModel):
    storage_mode: str
    db_file_name: str
    db_size_kb: float
    wal_enabled: bool
    total_batches: int
    total_vehicles: int
    persistent_location_tr: str

