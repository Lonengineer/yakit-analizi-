import type {
  AnomalyItem,
  AnomalyWorkbenchSummary,
  BenfordReport,
  ExecutiveIntelligenceResponse,
  FleetCommandCenterResponse,
  FuelType,
  IngestionBatchHistory,
  OverviewKpi,
  PaginatedResponse,
  QuarantineItem,
  ReconciliationItem,
  SeedDatasetResponse,
  SmartImportReport,
  SourceFileType,
  StationHourCell,
  StorageInfo,
  Vehicle360Dossier,
  VehicleDieselTimeline,
  VehicleItem,
  VehicleSpcSeries,
  WorkspaceExcelFile,
} from './types';

function getApiBase(): string {
  if (typeof window !== 'undefined' && window.desktopBridge?.apiBaseUrl) {
    return window.desktopBridge.apiBaseUrl;
  }
  return import.meta.env.VITE_API_BASE_URL ?? '/api/v1';
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers ?? {});
  if (typeof window !== 'undefined' && window.desktopBridge?.desktopToken) {
    headers.set('X-Desktop-Token', window.desktopBridge.desktopToken);
  }
  const res = await fetch(`${getApiBase()}${path}`, {
    ...init,
    headers,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = body?.error?.message ?? `Sunucu hatası (${res.status})`;
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export interface DateWindowQuery {
  startDate?: string;
  endDate?: string;
}

function applyDateWindow(q: URLSearchParams, window?: DateWindowQuery): void {
  if (window?.startDate) q.set('start_date', window.startDate);
  if (window?.endDate) q.set('end_date', window.endDate);
}

function withWindowQuery(basePath: string, window?: DateWindowQuery): string {
  const q = new URLSearchParams();
  applyDateWindow(q, window);
  const qs = q.toString();
  if (!qs) return basePath;
  return basePath.includes('?') ? `${basePath}&${qs}` : `${basePath}?${qs}`;
}

export const apiClient = {
  getOverview: (window?: DateWindowQuery) =>
    fetchJson<OverviewKpi>(withWindowQuery('/overview', window)),

  getFleetCommandCenter: (window?: DateWindowQuery) =>
    fetchJson<FleetCommandCenterResponse>(withWindowQuery('/fleet/command-center', window)),

  getVehicle360Dossier: (vehicleId: number, window?: DateWindowQuery) =>
    fetchJson<Vehicle360Dossier>(withWindowQuery(`/fleet/vehicles/${vehicleId}/dossier`, window)),

  getWorkspaceFiles: () => fetchJson<WorkspaceExcelFile[]>('/ingestion/workspace-files'),

  syncWorkspaceFile: (fileName: string, resetBefore = false) => {
    const q = new URLSearchParams({
      file_name: fileName,
      reset_before: String(resetBefore),
    });
    return fetchJson<SmartImportReport>(`/ingestion/sync-workspace-file?${q.toString()}`, {
      method: 'POST',
    });
  },

  getWorkbenchSummary: (fuelType: FuelType, vehicleIds: number[], window?: DateWindowQuery) => {
    const q = new URLSearchParams();
    if (vehicleIds.length > 0) {
      q.set('vehicle_ids', vehicleIds.join(','));
    }
    applyDateWindow(q, window);
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return fetchJson<AnomalyWorkbenchSummary>(`/workbench/${fuelType}${suffix}`);
  },

  seedDataset: (busCount: number) =>
    fetchJson<SeedDatasetResponse>('/ingestion/seed-demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bus_count: busCount,
        reset_existing: true,
        run_analysis: true,
      }),
    }),

  previewSmartImport: (file: File, sourceType: SourceFileType, sheetName?: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('source_type', sourceType);
    if (sheetName) form.append('sheet_name', sheetName);
    return fetchJson<SmartImportReport>('/ingestion/smart-preview', {
      method: 'POST',
      body: form,
    });
  },

  executeSmartSync: (file: File, sourceType: SourceFileType, sheetName?: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('source_type', sourceType);
    if (sheetName) form.append('sheet_name', sheetName);
    form.append('auto_analyze', 'true');
    return fetchJson<SmartImportReport>('/ingestion/smart-sync', {
      method: 'POST',
      body: form,
    });
  },

  uploadFile: (file: File, sourceType: SourceFileType) => {
    const form = new FormData();
    form.append('file', file);
    form.append('source_type', sourceType);
    form.append('auto_analyze', 'true');
    return fetchJson<{
      batch_id: number;
      valid_rows: number;
      quarantined_rows: number;
      status: string;
    }>('/ingestion/upload', {
      method: 'POST',
      body: form,
    });
  },

  getVehicles: (params: {
    fuelType?: FuelType;
    search?: string;
    limit?: number;
    offset?: number;
  }) => {
    const q = new URLSearchParams();
    if (params.fuelType) q.set('fuel_type', params.fuelType);
    if (params.search) q.set('search', params.search);
    q.set('limit', String(params.limit ?? 500));
    q.set('offset', String(params.offset ?? 0));
    return fetchJson<PaginatedResponse<VehicleItem>>(`/vehicles?${q.toString()}`);
  },

  getQuarantine: (params: {
    severity?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }) => {
    const q = new URLSearchParams();
    if (params.severity) q.set('severity', params.severity);
    if (params.search) q.set('search', params.search);
    q.set('limit', String(params.limit ?? 200));
    q.set('offset', String(params.offset ?? 0));
    return fetchJson<PaginatedResponse<QuarantineItem>>(`/quarantine?${q.toString()}`);
  },

  getReconciliation: (onlyDuplicates = false) =>
    fetchJson<PaginatedResponse<ReconciliationItem>>(
      `/reconciliation?only_duplicates=${onlyDuplicates}&limit=200`
    ),

  getAnomalies: (
    fuelType: FuelType,
    params: {
      vehicleIds?: number[];
      rule?: string;
      minConsensus?: number;
      severity?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
      limit?: number;
      offset?: number;
    }
  ) => {
    const q = new URLSearchParams();
    if (params.vehicleIds && params.vehicleIds.length > 0) {
      q.set('vehicle_ids', params.vehicleIds.join(','));
    }
    if (params.rule) q.set('rule', params.rule);
    if (params.minConsensus && params.minConsensus > 1) {
      q.set('min_consensus', String(params.minConsensus));
    }
    if (params.severity) q.set('severity', params.severity);
    if (params.search) q.set('search', params.search);
    if (params.startDate) q.set('start_date', params.startDate);
    if (params.endDate) q.set('end_date', params.endDate);
    q.set('limit', String(params.limit ?? 250));
    q.set('offset', String(params.offset ?? 0));
    return fetchJson<PaginatedResponse<AnomalyItem>>(`/anomalies/${fuelType}?${q.toString()}`);
  },

  getCngSpcSeries: (vehicleId: number, window?: DateWindowQuery) =>
    fetchJson<VehicleSpcSeries>(
      withWindowQuery(`/cng/vehicles/${vehicleId}/spc-series?max_points=140`, window)
    ),

  getDieselTimelineSeries: (vehicleId: number, window?: DateWindowQuery) =>
    fetchJson<VehicleDieselTimeline>(
      withWindowQuery(`/diesel/vehicles/${vehicleId}/timeline-series?max_points=140`, window)
    ),

  getBenfordReports: (window?: DateWindowQuery) =>
    fetchJson<BenfordReport[]>(withWindowQuery('/forensics/benford', window)),

  getStationHeatmap: (window?: DateWindowQuery) =>
    fetchJson<StationHourCell[]>(withWindowQuery('/diesel/station-heatmap', window)),

  getExecutiveIntelligence: (window?: DateWindowQuery) =>
    fetchJson<ExecutiveIntelligenceResponse>(withWindowQuery('/executive-intelligence', window)),

  getIngestionBatches: (limit = 20) =>
    fetchJson<IngestionBatchHistory[]>(`/ingestion/batches?limit=${limit}`),

  getStorageInfo: () => fetchJson<StorageInfo>('/system/storage-info'),
};
