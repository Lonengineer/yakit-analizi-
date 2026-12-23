export type FuelType = 'CNG' | 'DIESEL';
export type SourceFileType =
  | 'AUTO_WORKBOOK'
  | 'FLEET_SUMMARY'
  | 'CNG_TRANSACTIONS'
  | 'DIESEL_TRANSACTIONS'
  | 'OPERATIONS_TELEMETRY';

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export interface OverviewKpi {
  total_vehicles: number;
  cng_vehicles: number;
  diesel_vehicles: number;
  cng_transactions: number;
  diesel_transactions: number;
  avg_data_quality_score: number;
  quarantined_total: number;
  quarantined_rejected: number;
  quarantined_isolated_warnings: number;
  duplicate_plates_reconciled: number;
  cng_anomalies_count: number;
  diesel_anomalies_count: number;
  critical_anomalies_count: number;
  benford_suspect_count: number;
  estimated_excess_cng_m3: number;
  estimated_excess_diesel_liters: number;
  min_data_date?: string | null;
  max_data_date?: string | null;
  active_start_date?: string | null;
  active_end_date?: string | null;
}

export interface VehicleItem {
  id: number;
  plate_number: string;
  brand: string;
  model: string;
  fuel_type: FuelType;
  body_type: string;
  manufacture_year: number | null;
  current_garage: string;
  passenger_capacity: number | null;
  data_quality_score: number;
  quality_metrics: Record<string, number>;
}

export interface QuarantineItem {
  id: number;
  batch_id: number;
  source_type: string;
  row_index: number;
  plate_hint: string | null;
  error_code: string;
  severity: string;
  error_message_tr: string;
  raw_row: Record<string, unknown>;
  created_at: string;
}

export interface ReconciliationItem {
  id: number;
  plate_number: string;
  garage_name: string;
  period_label: string;
  active_hours: number | null;
  reported_avg_km: number | null;
  avg_passengers: number | null;
  is_duplicate_plate: boolean;
  resolution_action: string;
  resolution_note_tr: string;
}

export interface ShapItem {
  feature_key: string;
  feature_label_tr: string;
  feature_value: number;
  shap_delta: number;
}

export interface AnomalyItem {
  id: number;
  engine_type: FuelType;
  vehicle_id: number;
  plate_number: string;
  triggered_rules: string[];
  consensus_count?: number;
  statistical_metric: number;
  ml_risk_score: number;
  severity: string;
  shap_values: ShapItem[];
  explanation_tr: string;
  estimated_excess_fuel: number;
  context: Record<string, unknown>;
  detected_at: string;
}

export interface SpcPoint {
  tx_id: number;
  refuel_date: string;
  odometer_km: number;
  delta_km: number | null;
  volume_m3: number;
  consumption_m3_per_100km: number | null;
  ewma_value: number | null;
  cusum_value: number | null;
  odometer_status: string;
  anomaly_id?: number | null;
  anomaly_severity?: string | null;
  triggered_rules?: string[];
  point_callout_tr?: string | null;
  plain_reason_tr?: string | null;
}

export interface VehicleSpcSeries {
  vehicle_id: number;
  plate_number: string;
  garage_name: string;
  baseline_mean: number;
  spc_warning_ucl: number;
  spc_ucl: number;
  cusum_ucl: number;
  points: SpcPoint[];
}

export interface DieselTimelinePoint {
  tx_id: number;
  refuel_timestamp: string;
  short_label: string;
  station_name: string;
  volume_liters: number;
  delta_hours: number | null;
  ewma_liters: number;
  hour_of_day: number;
  is_night_refuel: boolean;
  anomaly_id?: number | null;
  anomaly_severity?: string | null;
  triggered_rules?: string[];
  point_callout_tr?: string | null;
  plain_reason_tr?: string | null;
}

export interface VehicleDieselTimeline {
  vehicle_id: number;
  plate_number: string;
  garage_name: string;
  median_liters: number;
  median_interval_hours: number;
  min_safe_interval_hours: number;
  points: DieselTimelinePoint[];
}

export interface VehicleWorkbenchRank {
  vehicle_id: number;
  plate_number: string;
  garage_name: string;
  manufacture_year: number | null;
  tx_count: number;
  primary_metric_value: number;
  anomaly_count: number;
  max_risk_score: number;
  excess_fuel: number;
  inspection_status: 'INSPECTION_RECOMMENDED' | 'WATCHLIST' | 'NORMAL';
  consensus_score_pct: number;
  distinct_algorithms: string[];
  recommended_action_tr: string;
  inspection_reasons_tr: string[];
}

export interface AnomalyWorkbenchSummary {
  fuel_type: FuelType;
  scope_mode: 'FLEET' | 'MULTI_VEHICLE' | 'SINGLE_VEHICLE';
  selected_vehicle_count: number;
  total_fleet_count: number;
  total_transactions: number;
  total_fuel_volume: number;
  anomaly_count: number;
  inspection_recommended_vehicle_count: number;
  watchlist_vehicle_count: number;
  multi_model_consensus_count: number;
  total_excess_fuel: number;
  detector_counts: Record<string, number>;
  vehicle_rankings: VehicleWorkbenchRank[];
}

export interface DiffSample {
  action: 'INSERT' | 'UPDATE' | 'QUARANTINE';
  key_label: string;
  summary_tr: string;
}

export interface SheetDetectionInfo {
  sheet_name: string;
  detected_kind: string;
  detected_label_tr: string;
  row_count: number;
  header_row_index: number;
  processed: boolean;
}

export interface ColumnMappingInfo {
  raw_header: string;
  normalized_key: string;
  canonical_field: string;
  canonical_label_tr: string;
  match_type: 'EXACT' | 'SYNONYM' | 'FUZZY' | 'NEW_EXTRA';
  confidence: number;
}

export interface SmartImportReport {
  file_name: string;
  source_type: SourceFileType;
  dry_run: boolean;
  total_rows_in_file: number;
  in_file_duplicates_collapsed: number;
  inserted_count: number;
  updated_count: number;
  unchanged_skipped_count: number;
  quarantined_count: number;
  duration_ms: number;
  samples: DiffSample[];
  sheets_detected: SheetDetectionInfo[];
  column_mappings: ColumnMappingInfo[];
  new_extra_columns: string[];
  inactive_empty_count?: number;
  missing_odometer_preserved_count?: number;
  rejected_quarantine_count?: number;
  isolated_warning_count?: number;
  row_accounting_balanced?: boolean;
  quarantine_breakdown?: Record<string, number>;
}

export interface WorkspaceExcelFile {
  file_name: string;
  size_kb: number;
  sheet_names: string[];
}

export interface FleetCommandVehicle {
  vehicle_id: number;
  plate_number: string;
  brand: string;
  model: string;
  fuel_type: FuelType;
  body_type: string;
  manufacture_year: number | null;
  vehicle_age: number | null;
  current_garage: string;
  passenger_capacity: number | null;
  data_quality_score: number;
  tx_count: number;
  total_fuel_volume: number;
  fuel_unit: string;
  avg_primary_metric: number;
  latest_odometer_km: number | null;
  last_refuel_label: string | null;
  stations_visited: string;
  anomaly_count: number;
  critical_count: number;
  excess_fuel: number;
  consensus_score_pct: number;
  inspection_status: 'INSPECTION_RECOMMENDED' | 'WATCHLIST' | 'NORMAL';
  distinct_algorithms: string[];
  recommended_action_tr: string;
  distinct_routes_count: number;
  distinct_drivers_count: number;
  trips_12d: number;
  est_km_9m: number;
  est_passengers_9m: number;
  route_codes_csv: string;
  fuel_per_100km_operational: number | null;
}

export interface FleetCommandCenterResponse {
  total_vehicles: number;
  cng_vehicles: number;
  diesel_vehicles: number;
  inspection_recommended_count: number;
  watchlist_count: number;
  normal_count: number;
  total_cng_volume_m3: number;
  total_diesel_volume_liters: number;
  total_est_passengers_9m: number;
  total_est_km_9m: number;
  garages: string[];
  items: FleetCommandVehicle[];
}

export interface MonthlyFuelPoint {
  month_label: string;
  volume: number;
}

export interface VehicleRouteItem {
  route_no: string;
  route_id: string;
  route_length_km: number | null;
  trips_12d: number;
  passengers_12d: number;
  trip_km_12d: number;
  est_passengers_9m: number;
  est_km_9m: number;
  distinct_drivers_12d: number;
  zero_km_trips: number;
  data_note: string;
}

export interface VehicleDriverItem {
  driver_code: string;
  routes_csv: string;
  trips_12d: number;
  passengers_12d: number;
  trip_km_12d: number;
  active_days: number;
  first_seen: string;
  last_seen: string;
}

export interface RecentRefuelItem {
  tx_id: number;
  timestamp_label: string;
  location_name: string;
  volume: number;
  unit: string;
  odometer_km: number | null;
  metric_label: string;
}

export interface Vehicle360Dossier {
  vehicle: FleetCommandVehicle;
  inspection_reasons_tr: string[];
  monthly_fuel: MonthlyFuelPoint[];
  routes: VehicleRouteItem[];
  drivers: VehicleDriverItem[];
  recent_refuels: RecentRefuelItem[];
  extra_attributes: Record<string, unknown>;
}

export interface BenfordReport {
  id: number;
  fuel_type: string;
  scope_type: string;
  scope_name: string;
  sample_size: number;
  observed_freq: Record<string, number>;
  expected_freq: Record<string, number>;
  observed_counts: Record<string, number>;
  chi2_stat: number;
  p_value: number;
  mad_value: number;
  conformity_status: string;
  is_manipulated_suspect: boolean;
  report_tr: string;
}

export interface StationHourCell {
  station_name: string;
  hour_of_day: number;
  tx_count: number;
  total_liters: number;
}

export interface SeedDatasetResponse {
  description: string;
  total_vehicles: number;
  cng_valid_rows: number;
  diesel_valid_rows: number;
  quarantined_rows: number;
  cng_anomalies_found: number;
  diesel_anomalies_found: number;
  total_duration_ms: number;
}

export interface CarbonImpact {
  cng_co2e_kg: number;
  diesel_co2e_kg: number;
  total_co2e_kg: number;
  total_co2e_tons: number;
  cng_factor_kg_per_m3: number;
  diesel_factor_kg_per_l: number;
}

export interface PeerBenchmarkFinding {
  vehicle_id: number;
  plate_number: string;
  fuel_type: string;
  cohort_label: string;
  garage_name: string;
  tx_count: number;
  vehicle_median_metric: number;
  cohort_median_metric: number;
  metric_unit: string;
  excess_pct_over_peers: number;
  shrunk_robust_z: number;
  estimated_excess_volume: number;
  volume_unit: string;
  has_self_spc_anomaly: boolean;
  plain_summary_tr: string;
}

export interface TankEnvelopeFinding {
  tx_id: number;
  vehicle_id: number;
  plate_number: string;
  fuel_type: string;
  timestamp_label: string;
  location_name: string;
  finding_kind: 'SINGLE_OVERFILL' | 'RAPID_CUMULATIVE_OVERFILL' | string;
  observed_volume: number;
  reference_envelope: number;
  volume_unit: string;
  delta_minutes: number | null;
  plain_summary_tr: string;
}

export interface SeasonalWavePoint {
  period_label: string;
  fuel_type: string;
  active_vehicle_count: number;
  fleet_median_metric: number;
  baseline_fleet_metric: number;
  wave_pct: number;
  interpretation_tr: string;
}

export interface VehicleActionAttribution {
  vehicle_id: number;
  plate_number: string;
  fuel_type: string;
  garage_name: string;
  attribution_category:
    'MECHANICAL_CANDIDATE' | 'OPERATIONAL_ROUTE_SHIFT' | 'PUMP_DISPATCH_AUDIT' | string;
  attribution_label_tr: string;
  confidence_note_tr: string;
  primary_evidence_tr: string;
  recommended_unit_tr: string;
  estimated_excess_fuel: number;
  fuel_unit: string;
  fleet_wave_pct?: number | null;
  vehicle_net_excess_pct?: number | null;
}

export interface PassengerEfficiencySummary {
  passenger_data_available: boolean;
  vehicles_with_passenger_data: number;
  total_estimated_passengers: number;
  cng_m3_per_1000_passengers: number | null;
  diesel_liters_per_1000_passengers: number | null;
  note_tr: string;
}

export interface ExecutiveIntelligenceResponse {
  telemetry_coverage: 'FULL_OPERATIONAL' | 'FUEL_ONLY' | string;
  seasonal_adjustment_available: boolean;
  carbon_impact: CarbonImpact;
  passenger_efficiency: PassengerEfficiencySummary;
  chronic_peer_outliers: PeerBenchmarkFinding[];
  tank_envelope_findings: TankEnvelopeFinding[];
  seasonal_waves: SeasonalWavePoint[];
  action_attributions: VehicleActionAttribution[];
}

export interface IngestionBatchHistory {
  id: number;
  file_name: string;
  source_type: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  quarantined_rows: number;
  duplicate_rows_skipped: number;
  duration_ms: number;
  ingested_at: string;
}

export interface StorageInfo {
  storage_mode: string;
  db_file_name: string;
  db_size_kb: number;
  wal_enabled: boolean;
  total_batches: number;
  total_vehicles: number;
  persistent_location_tr: string;
}
