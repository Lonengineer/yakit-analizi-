import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowRight,
  Bus,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Database,
  ExternalLink,
  FileBarChart2,
  Flame,
  Gauge,
  Info,
  Printer,
  RotateCcw,
  X,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { AnomalyItem, FuelType, OverviewKpi } from '../api/types';
import { AnnotatedCngChart, AnnotatedDieselChart } from '../components/AnnotatedCharts';
import { AnimatedNumber, ChartSkeleton } from '../components/MotionPrimitives';
import { ShapInspectorCard } from '../components/ShapInspectorCard';
import { TimeRangeCapsule } from '../components/TimeRangeCapsule';
import { printFleetOverviewSheet } from '../lib/exportUtils';
import {
  buildPlainAnomalyDiagnosticTR,
  formatCurrencyTR,
  formatDateTR,
  formatIntegerTR,
  formatNumberTR,
  humanizeInspectionReasonTR,
  inspectionPriorityLabelTR,
  severityBadgeClass,
} from '../lib/formatters';
import { useTimeFilter } from '../lib/TimeFilterContext';

const FALLBACK_QUERY_CLIENT = new QueryClient({
  defaultOptions: {
    queries: { retry: false },
  },
});

const SEVERITY_PRIORITY: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

export interface OverviewDashboardProps {
  overview: OverviewKpi | undefined;
  isLoading?: boolean;
  isError?: boolean;
  onRetryOverview?: () => void;
  cngPrice: number;
  dieselPrice: number;
  onCngPriceChange: (val: number) => void;
  onDieselPriceChange: (val: number) => void;
  onInspectPriorityRecords?: (preferredFuel?: FuelType) => void;
  onNavigateAnomaly: (fuelType: FuelType, vehicleId?: number) => void;
  onOpenVehicleDossier?: (vehicleId: number) => void;
  onNavigateFleet: (fuel?: 'ALL' | FuelType) => void;
  onNavigateForensics?: () => void;
  onNavigateDataCenter?: () => void;
  onNavigateExecutiveReport?: () => void;
}

interface ExtractedAnomalySummary {
  refuelDateLabel: string;
  observedText: string;
  comparisonText: string;
  reasonText: string;
  locationText: string;
}

function extractAnomalyQuickSummary(item: AnomalyItem): ExtractedAnomalySummary {
  const ctx = item.context ?? {};

  if (item.engine_type === 'CNG') {
    const dateRaw = ctx['refuel_date'] ?? item.detected_at;
    const cons =
      typeof ctx['consumption_m3_per_100km'] === 'number'
        ? (ctx['consumption_m3_per_100km'] as number)
        : null;
    const vol = typeof ctx['volume_m3'] === 'number' ? (ctx['volume_m3'] as number) : null;
    const meanVal =
      typeof ctx['baseline_mean'] === 'number'
        ? (ctx['baseline_mean'] as number)
        : typeof ctx['vehicle_mean_m3_per_100km'] === 'number'
          ? (ctx['vehicle_mean_m3_per_100km'] as number)
          : null;
    const uclVal = typeof ctx['spc_ucl'] === 'number' ? (ctx['spc_ucl'] as number) : null;
    const dkm = typeof ctx['delta_km'] === 'number' ? (ctx['delta_km'] as number) : null;
    const loc =
      typeof ctx['station_name'] === 'string'
        ? ctx['station_name']
        : typeof ctx['garage_name'] === 'string'
          ? ctx['garage_name']
          : 'CNG İstasyonu';

    const observedParts: string[] = [];
    if (cons !== null) observedParts.push(`${formatNumberTR(cons, 1)} m³/100 km`);
    if (vol !== null) observedParts.push(`${formatNumberTR(vol, 1)} m³ dolum`);
    if (observedParts.length === 0) {
      observedParts.push(`+${formatNumberTR(item.estimated_excess_fuel, 1)} m³ tahmini fark`);
    }

    const compParts: string[] = [];
    if (meanVal !== null)
      compParts.push(`Araç ortalaması: ${formatNumberTR(meanVal, 1)} m³/100 km`);
    if (uclVal !== null) compParts.push(`Üst kontrol sınırı: ${formatNumberTR(uclVal, 1)}`);
    if (dkm !== null) compParts.push(`Alınan mesafe: ${formatIntegerTR(dkm)} km`);
    if (compParts.length === 0) {
      compParts.push('Aracın geçmiş tüketim ortalaması ve 3σ kontrol aralığı');
    }

    return {
      refuelDateLabel: formatDateTR(dateRaw, false),
      observedText: observedParts.join(' · '),
      comparisonText: compParts.join(' · '),
      reasonText: humanizeInspectionReasonTR(item.explanation_tr),
      locationText: loc,
    };
  }

  const tsRaw = ctx['refuel_timestamp'] ?? item.detected_at;
  const liters = typeof ctx['volume_liters'] === 'number' ? (ctx['volume_liters'] as number) : null;
  const deltaH = typeof ctx['delta_hours'] === 'number' ? (ctx['delta_hours'] as number) : null;
  const stMedian =
    typeof ctx['station_median_liters'] === 'number'
      ? (ctx['station_median_liters'] as number)
      : null;
  const station =
    typeof ctx['station_name'] === 'string' ? ctx['station_name'] : 'Motorin İstasyonu';

  const observedText =
    liters !== null
      ? `${formatNumberTR(liters, 1)} L dolum`
      : `+${formatNumberTR(item.estimated_excess_fuel, 1)} L tahmini fark`;

  const compParts: string[] = [];
  if (stMedian !== null) compParts.push(`İstasyon emsal medyanı: ${formatNumberTR(stMedian, 1)} L`);
  if (deltaH !== null) compParts.push(`Önceki dolumdan süre: ${formatNumberTR(deltaH, 1)} saat`);
  if (compParts.length === 0) {
    compParts.push('İstasyon emsal dolum medyanı ve dolum sıklığı modeli');
  }

  return {
    refuelDateLabel: formatDateTR(tsRaw, true),
    observedText,
    comparisonText: compParts.join(' · '),
    reasonText: humanizeInspectionReasonTR(item.explanation_tr),
    locationText: station,
  };
}

export function OverviewDashboard({
  overview,
  isLoading = false,
  isError = false,
  onRetryOverview,
  cngPrice,
  dieselPrice,
  onCngPriceChange,
  onDieselPriceChange,
  onInspectPriorityRecords,
  onNavigateAnomaly,
  onOpenVehicleDossier,
  onNavigateFleet,
  onNavigateForensics,
  onNavigateDataCenter,
  onNavigateExecutiveReport,
}: OverviewDashboardProps): React.ReactElement {
  const { timeWindow, activeRangeLabelTR } = useTimeFilter();
  const contextQueryClient = useContext(QueryClientContext);
  const hasQueryProvider = Boolean(contextQueryClient);
  const effectiveQueryClient = contextQueryClient ?? FALLBACK_QUERY_CLIENT;

  const [trendFuel, setTrendFuel] = useState<FuelType>('CNG');
  const [cngMetricMode, setCngMetricMode] = useState<'volume' | 'consumption'>('volume');
  const [selectedCngVehicleId, setSelectedCngVehicleId] = useState<number | null>(null);
  const [selectedDieselVehicleId, setSelectedDieselVehicleId] = useState<number | null>(null);

  const [diagnosticsOpen, setDiagnosticsOpen] = useState<boolean>(false);
  const [cngMethodOpen, setCngMethodOpen] = useState<boolean>(false);
  const [dieselMethodOpen, setDieselMethodOpen] = useState<boolean>(false);
  const [qualityDialogOpen, setQualityDialogOpen] = useState<boolean>(false);
  const [costDialogOpen, setCostDialogOpen] = useState<boolean>(false);

  const [activeRecord, setActiveRecord] = useState<AnomalyItem | null>(null);
  const lastRecordTriggerRef = useRef<HTMLButtonElement | null>(null);

  const hasOverview = overview !== undefined;
  const totalTx = hasOverview ? overview.cng_transactions + overview.diesel_transactions : null;
  const totalAnoms = hasOverview
    ? overview.cng_anomalies_count + overview.diesel_anomalies_count
    : null;
  const cngRiskTL = (overview?.estimated_excess_cng_m3 ?? 0) * cngPrice;
  const dieselRiskTL = (overview?.estimated_excess_diesel_liters ?? 0) * dieselPrice;
  const totalRiskTL = hasOverview ? cngRiskTL + dieselRiskTL : null;

  /* Dönemsel Özet & Araç Listesi (Eğilim grafiği araç seçimi ve dönem özeti için) */
  const cngWorkbenchQuery = useQuery(
    {
      queryKey: [
        'overview-workbench',
        'CNG',
        timeWindow.startDate ?? 'ALL',
        timeWindow.endDate ?? 'ALL',
      ],
      queryFn: () => apiClient.getWorkbenchSummary('CNG', [], timeWindow),
      enabled: hasQueryProvider,
    },
    effectiveQueryClient
  );

  const dieselWorkbenchQuery = useQuery(
    {
      queryKey: [
        'overview-workbench',
        'DIESEL',
        timeWindow.startDate ?? 'ALL',
        timeWindow.endDate ?? 'ALL',
      ],
      queryFn: () => apiClient.getWorkbenchSummary('DIESEL', [], timeWindow),
      enabled: hasQueryProvider,
    },
    effectiveQueryClient
  );

  /* Öncelikli Kayıtlar (CNG + Motorin birleşik öncelik sırası) */
  const cngAnomaliesQuery = useQuery(
    {
      queryKey: [
        'overview-priority-anomalies',
        'CNG',
        timeWindow.startDate ?? 'ALL',
        timeWindow.endDate ?? 'ALL',
      ],
      queryFn: () =>
        apiClient.getAnomalies('CNG', {
          startDate: timeWindow.startDate,
          endDate: timeWindow.endDate,
          limit: 60,
        }),
      enabled: hasQueryProvider,
    },
    effectiveQueryClient
  );

  const dieselAnomaliesQuery = useQuery(
    {
      queryKey: [
        'overview-priority-anomalies',
        'DIESEL',
        timeWindow.startDate ?? 'ALL',
        timeWindow.endDate ?? 'ALL',
      ],
      queryFn: () =>
        apiClient.getAnomalies('DIESEL', {
          startDate: timeWindow.startDate,
          endDate: timeWindow.endDate,
          limit: 60,
        }),
      enabled: hasQueryProvider,
    },
    effectiveQueryClient
  );

  const cngVehiclesWithTx = useMemo(
    () => (cngWorkbenchQuery.data?.vehicle_rankings ?? []).filter((v) => v.tx_count > 0),
    [cngWorkbenchQuery.data]
  );

  const dieselVehiclesWithTx = useMemo(
    () => (dieselWorkbenchQuery.data?.vehicle_rankings ?? []).filter((v) => v.tx_count > 0),
    [dieselWorkbenchQuery.data]
  );

  useEffect(() => {
    if (cngVehiclesWithTx.length > 0) {
      if (
        selectedCngVehicleId === null ||
        !cngVehiclesWithTx.some((v) => v.vehicle_id === selectedCngVehicleId)
      ) {
        setSelectedCngVehicleId(cngVehiclesWithTx[0]!.vehicle_id);
      }
    } else {
      setSelectedCngVehicleId(null);
    }
  }, [cngVehiclesWithTx, selectedCngVehicleId]);

  useEffect(() => {
    if (dieselVehiclesWithTx.length > 0) {
      if (
        selectedDieselVehicleId === null ||
        !dieselVehiclesWithTx.some((v) => v.vehicle_id === selectedDieselVehicleId)
      ) {
        setSelectedDieselVehicleId(dieselVehiclesWithTx[0]!.vehicle_id);
      }
    } else {
      setSelectedDieselVehicleId(null);
    }
  }, [dieselVehiclesWithTx, selectedDieselVehicleId]);

  /* Eğer seçili dönemde CNG ikmali 0 ama Motorin ikmali varsa otomatik Motorin sekmesini göster */
  useEffect(() => {
    if (
      overview &&
      overview.cng_transactions === 0 &&
      overview.diesel_transactions > 0 &&
      trendFuel === 'CNG'
    ) {
      setTrendFuel('DIESEL');
    }
  }, [overview, trendFuel]);

  const cngSeriesQuery = useQuery(
    {
      queryKey: [
        'overview-cng-series',
        selectedCngVehicleId,
        timeWindow.startDate ?? 'ALL',
        timeWindow.endDate ?? 'ALL',
      ],
      queryFn: () => apiClient.getCngSpcSeries(selectedCngVehicleId!, timeWindow),
      enabled: hasQueryProvider && trendFuel === 'CNG' && selectedCngVehicleId !== null,
    },
    effectiveQueryClient
  );

  const dieselSeriesQuery = useQuery(
    {
      queryKey: [
        'overview-diesel-series',
        selectedDieselVehicleId,
        timeWindow.startDate ?? 'ALL',
        timeWindow.endDate ?? 'ALL',
      ],
      queryFn: () => apiClient.getDieselTimelineSeries(selectedDieselVehicleId!, timeWindow),
      enabled: hasQueryProvider && trendFuel === 'DIESEL' && selectedDieselVehicleId !== null,
    },
    effectiveQueryClient
  );

  const prioritizedRecords = useMemo<AnomalyItem[]>(() => {
    const merged = [
      ...(cngAnomaliesQuery.data?.items ?? []),
      ...(dieselAnomaliesQuery.data?.items ?? []),
    ];
    merged.sort((a, b) => {
      const sevDiff = (SEVERITY_PRIORITY[b.severity] ?? 0) - (SEVERITY_PRIORITY[a.severity] ?? 0);
      if (sevDiff !== 0) return sevDiff;
      const consA = a.consensus_count ?? a.triggered_rules.length;
      const consB = b.consensus_count ?? b.triggered_rules.length;
      if (consB !== consA) return consB - consA;
      if (b.ml_risk_score !== a.ml_risk_score) return b.ml_risk_score - a.ml_risk_score;
      return b.id - a.id;
    });
    return merged.slice(0, 25);
  }, [cngAnomaliesQuery.data, dieselAnomaliesQuery.data]);

  const cngChartData = useMemo(() => {
    return (cngSeriesQuery.data?.points ?? []).map((pt) => ({
      ...pt,
      dateLabel: formatDateTR(pt.refuel_date, false),
    }));
  }, [cngSeriesQuery.data]);

  const hasValidCngDistanceMetric = useMemo(
    () => cngChartData.some((pt) => pt.consumption_m3_per_100km !== null && (pt.delta_km ?? 0) > 0),
    [cngChartData]
  );

  useEffect(() => {
    if (!hasValidCngDistanceMetric && cngMetricMode === 'consumption') {
      setCngMetricMode('volume');
    }
  }, [hasValidCngDistanceMetric, cngMetricMode]);

  const dieselChartData = useMemo(() => {
    return (dieselSeriesQuery.data?.points ?? []).map((pt) => ({
      ...pt,
      dateLabel: pt.short_label || formatDateTR(pt.refuel_timestamp, true),
    }));
  }, [dieselSeriesQuery.data]);

  const priorityListLoading = cngAnomaliesQuery.isLoading || dieselAnomaliesQuery.isLoading;
  const priorityListError = cngAnomaliesQuery.isError || dieselAnomaliesQuery.isError;

  const handlePrimaryPriorityAction = (): void => {
    const topFuel = prioritizedRecords[0]?.engine_type;
    if (onInspectPriorityRecords) {
      onInspectPriorityRecords(topFuel);
    } else {
      onNavigateAnomaly(topFuel ?? 'CNG');
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Sayfa Başlığı, Seçili Dönem ve Birincil Aksiyonlar */}
      <header className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-[var(--border-default)]">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
            Filo Yakıt Analizi
          </h1>
          <p
            className="text-xs text-[var(--text-secondary)] mt-0.5"
            data-testid="overview-selected-period"
          >
            Seçili dönem:{' '}
            <span className="font-semibold text-[var(--text-primary)]">{activeRangeLabelTR}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <TimeRangeCapsule />

          {onNavigateExecutiveReport && (
            <button
              type="button"
              data-testid="overview-executive-report-btn"
              onClick={onNavigateExecutiveReport}
              className="btn-secondary"
            >
              <FileBarChart2 className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
              <span>Yönetici Raporu</span>
            </button>
          )}

          <button
            type="button"
            data-testid="overview-all-buses-btn"
            onClick={() => onNavigateFleet()}
            className="btn-secondary"
          >
            <Bus className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            <span>
              Tüm Otobüsler
              {hasOverview ? ` (${formatIntegerTR(overview.total_vehicles)})` : ''}
            </span>
          </button>

          {hasOverview && overview.total_vehicles > 0 && (
            <button
              type="button"
              data-testid="overview-print-pdf-btn"
              onClick={() =>
                printFleetOverviewSheet(
                  overview,
                  activeRangeLabelTR,
                  cngPrice,
                  dieselPrice,
                  prioritizedRecords
                )
              }
              className="btn-secondary"
            >
              <Printer className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
              <span>Özet Rapor (PDF)</span>
            </button>
          )}

          <button
            type="button"
            data-testid="overview-priority-cta"
            onClick={handlePrimaryPriorityAction}
            className="btn-primary"
          >
            <span>Öncelikli kayıtları incele</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* İlk Kullanım Karşılama Kartı (Veritabanı boşken) */}
      {hasOverview && overview.total_vehicles === 0 && !isLoading && !isError && (
        <section
          data-testid="overview-empty-onboarding"
          className="surface-card p-6 border border-[var(--accent-border)] flex flex-wrap items-center justify-between gap-4"
        >
          <div className="space-y-1 max-w-xl">
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              İlk Analize Başlamak İçin Excel veya CSV Verisi Yükleyin
            </h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              CNG ve Motorin dolum kayıtlarınızı yüklediğinizde tüm otobüsler otomatik eşleştirilir
              ve verileriniz cihazınızda güvenle saklanır; uygulamayı kapattığınızda sıfırlanmaz.
            </p>
          </div>
          {onNavigateDataCenter && (
            <button type="button" onClick={onNavigateDataCenter} className="btn-primary shrink-0">
              <span>Veri Merkezi ve Denetim&apos;e Git</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </section>
      )}

      {/* 2. Masaüstünde Tek Alçak Satırda 4 KPI Kartı */}
      <section
        aria-label="Dönem özet göstergeleri"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
      >
        {/* KPI 1: İkmal kayıtları */}
        <div className="surface-card p-4 flex flex-col justify-between" data-testid="kpi-refuels">
          <div className="text-xs font-semibold text-[var(--text-secondary)]">İkmal kayıtları</div>
          <div className="text-2xl font-bold text-[var(--text-primary)] mt-1.5 tabular-nums">
            {isLoading ? (
              <span className="inline-block h-7 w-24 rounded animate-shimmer" aria-hidden="true" />
            ) : isError || totalTx === null ? (
              '—'
            ) : (
              <AnimatedNumber value={totalTx} formatter={(v) => formatIntegerTR(Math.round(v))} />
            )}
          </div>
          <div className="text-xs text-[var(--text-muted)] mt-2 truncate tabular-nums">
            {hasOverview
              ? `${formatIntegerTR(overview.cng_transactions)} CNG · ${formatIntegerTR(overview.diesel_transactions)} Motorin (${formatIntegerTR(overview.total_vehicles)} kayıtlı araç)`
              : isError
                ? 'Veri alınamadı'
                : 'Kayıtlar yükleniyor...'}
          </div>
        </div>

        {/* KPI 2: Veri güvenilirliği */}
        <div
          className="surface-card p-4 flex flex-col justify-between"
          data-testid="kpi-reliability"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              Veri güvenilirliği
            </span>
            <button
              type="button"
              data-testid="open-quality-basis-btn"
              aria-label="Veri güvenilirliği hesaplama dayanağını göster"
              onClick={() => setQualityDialogOpen(true)}
              className="text-[11px] font-medium text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1"
            >
              <Info className="w-3.5 h-3.5" />
              <span>Dayanak</span>
            </button>
          </div>
          <div className="text-2xl font-bold text-[var(--text-primary)] mt-1.5 tabular-nums">
            {isLoading ? (
              <span className="inline-block h-7 w-20 rounded animate-shimmer" aria-hidden="true" />
            ) : isError || !hasOverview ? (
              '—'
            ) : (
              <>
                %
                <AnimatedNumber
                  value={overview.avg_data_quality_score}
                  formatter={(v) => formatNumberTR(v, 1)}
                />
              </>
            )}
          </div>
          <div className="text-xs text-[var(--text-muted)] mt-2 truncate tabular-nums">
            {hasOverview
              ? overview.quarantined_total === 0
                ? 'Hariç tutulan kayıt yok'
                : `${formatIntegerTR(overview.quarantined_total)} hariç/izole kayıt (${formatIntegerTR(overview.quarantined_rejected)} red, ${formatIntegerTR(overview.quarantined_isolated_warnings)} sayaç)`
              : isError
                ? 'Veri alınamadı'
                : 'Kalite metrikleri yükleniyor...'}
          </div>
        </div>

        {/* KPI 3: Anomali sinyalleri */}
        <div className="surface-card p-4 flex flex-col justify-between" data-testid="kpi-anomalies">
          <div className="text-xs font-semibold text-[var(--text-secondary)]">
            Anomali sinyalleri
          </div>
          <div className="flex flex-wrap items-baseline gap-2 mt-1.5 tabular-nums">
            <span className="text-2xl font-bold text-[var(--text-primary)]">
              {isLoading ? (
                <span
                  className="inline-block h-7 w-16 rounded animate-shimmer"
                  aria-hidden="true"
                />
              ) : isError || totalAnoms === null ? (
                '—'
              ) : (
                <AnimatedNumber
                  value={totalAnoms}
                  formatter={(v) => formatIntegerTR(Math.round(v))}
                />
              )}
            </span>
            {hasOverview && !isLoading && !isError && (
              <span
                className={`px-2 py-0.5 rounded text-xs font-semibold ${
                  overview.critical_anomalies_count > 0 ? 'badge-critical' : 'badge-normal'
                }`}
              >
                {formatIntegerTR(overview.critical_anomalies_count)} öncelikli
              </span>
            )}
          </div>
          <div className="text-xs text-[var(--text-muted)] mt-2 truncate tabular-nums">
            {hasOverview
              ? `${formatIntegerTR(overview.cng_anomalies_count)} CNG · ${formatIntegerTR(overview.diesel_anomalies_count)} Motorin`
              : isError
                ? 'Veri alınamadı'
                : 'Sinyal dağılımı yükleniyor...'}
          </div>
        </div>

        {/* KPI 4: İncelenecek tahmini tutar */}
        <div
          className="surface-card p-4 flex flex-col justify-between"
          data-testid="kpi-estimated-amount"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              İncelenecek tahmini tutar
            </span>
            <button
              type="button"
              data-testid="open-cost-simulator-btn"
              aria-label="Tahmini tutar hesaplama açıklaması ve birim fiyat ayarları"
              onClick={() => setCostDialogOpen(true)}
              className="text-[11px] font-medium text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1"
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>Hesaplama</span>
            </button>
          </div>
          <div className="flex items-baseline gap-2 mt-1.5 tabular-nums">
            <span className="text-2xl font-bold text-[var(--text-primary)]">
              {isLoading ? (
                <span
                  className="inline-block h-7 w-28 rounded animate-shimmer"
                  aria-hidden="true"
                />
              ) : isError || totalRiskTL === null ? (
                '—'
              ) : (
                <>
                  ~
                  <AnimatedNumber value={totalRiskTL} formatter={(v) => formatCurrencyTR(v)} />
                </>
              )}
            </span>
            {hasOverview && !isLoading && !isError && (
              <span className="text-[11px] font-medium text-[var(--text-muted)]">Tahmin</span>
            )}
          </div>
          <div className="text-xs text-[var(--text-muted)] mt-2 truncate tabular-nums">
            CNG {formatNumberTR(cngPrice, 1)} ₺/m³ · Motorin {formatNumberTR(dieselPrice, 1)} ₺/L
          </div>
        </div>
      </section>

      {/* 3. İki Sütunlu Ana Çalışma Alanı (Sol ~2/3 İkmal Eğilimi, Sağ ~1/3 Öncelikli Kayıtlar) */}
      <section
        aria-label="Dönemsel ikmal eğilimi ve öncelikli kayıtlar"
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
      >
        {/* SOL SÜTUN (8/12 ≈ 2/3): İkmal Eğilimi */}
        <div
          className="lg:col-span-8 surface-card p-4 sm:p-5 space-y-4"
          data-testid="overview-refuel-trend-card"
        >
          <Tabs.Root
            value={trendFuel}
            onValueChange={(val) => setTrendFuel(val as FuelType)}
            className="space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)]">İkmal eğilimi</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Farklı ölçü birimleri nedeniyle CNG (m³) ve Motorin (L) serileri ayrı sekmelerde
                  gösterilir
                </p>
              </div>

              <Tabs.List
                aria-label="Yakıt türüne göre ikmal eğilimi"
                className="inline-flex p-1 rounded-lg surface-subtle"
              >
                <Tabs.Trigger
                  value="CNG"
                  data-testid="trend-tab-CNG"
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    trendFuel === 'CNG'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  CNG (m³)
                </Tabs.Trigger>
                <Tabs.Trigger
                  value="DIESEL"
                  data-testid="trend-tab-DIESEL"
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    trendFuel === 'DIESEL'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Motorin (L)
                </Tabs.Trigger>
              </Tabs.List>
            </div>

            {/* CNG Sekmesi */}
            <Tabs.Content value="CNG" className="space-y-3 focus:outline-none">
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label
                    htmlFor="overview-cng-vehicle-select"
                    className="font-medium text-[var(--text-secondary)]"
                  >
                    Araç:
                  </label>
                  <select
                    id="overview-cng-vehicle-select"
                    data-testid="overview-cng-vehicle-select"
                    value={selectedCngVehicleId ?? ''}
                    disabled={cngVehiclesWithTx.length === 0}
                    onChange={(e) => setSelectedCngVehicleId(Number(e.target.value))}
                    className="control-input px-2.5 py-1 text-xs font-mono"
                  >
                    {cngVehiclesWithTx.length === 0 ? (
                      <option value="">Dönemde CNG ikmali yok</option>
                    ) : (
                      cngVehiclesWithTx.map((v) => (
                        <option key={v.vehicle_id} value={v.vehicle_id}>
                          {v.plate_number} ({v.garage_name} · {v.tx_count} ikmal)
                        </option>
                      ))
                    )}
                  </select>
                  {cngWorkbenchQuery.data && (
                    <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      Dönem toplamı:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {formatNumberTR(cngWorkbenchQuery.data.total_fuel_volume, 0)} m³
                      </strong>
                    </span>
                  )}
                </div>

                {hasValidCngDistanceMetric && (
                  <div
                    role="group"
                    aria-label="CNG grafik metriği"
                    className="inline-flex p-0.5 rounded-md surface-subtle text-[11px]"
                  >
                    <button
                      type="button"
                      data-testid="cng-metric-volume"
                      aria-pressed={cngMetricMode === 'volume'}
                      onClick={() => setCngMetricMode('volume')}
                      className={`px-2.5 py-1 rounded font-medium transition ${
                        cngMetricMode === 'volume'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold border border-[var(--border-default)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Dolum hacmi (m³)
                    </button>
                    <button
                      type="button"
                      data-testid="cng-metric-consumption"
                      aria-pressed={cngMetricMode === 'consumption'}
                      onClick={() => setCngMetricMode('consumption')}
                      className={`px-2.5 py-1 rounded font-medium transition ${
                        cngMetricMode === 'consumption'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold border border-[var(--border-default)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Birim tüketim (m³/100 km)
                    </button>
                  </div>
                )}
              </div>

              {cngWorkbenchQuery.isLoading || cngSeriesQuery.isLoading ? (
                <ChartSkeleton label="CNG ikmal eğilimi yükleniyor" />
              ) : cngWorkbenchQuery.isError || cngSeriesQuery.isError ? (
                <div
                  role="alert"
                  className="rounded-lg badge-critical p-4 text-xs flex items-center justify-between gap-3"
                >
                  <span>CNG ikmal serisi yüklenemedi.</span>
                  <button
                    type="button"
                    onClick={() => {
                      void cngWorkbenchQuery.refetch();
                      void cngSeriesQuery.refetch();
                      onRetryOverview?.();
                    }}
                    className="btn-secondary text-xs py-1 px-2.5"
                  >
                    Yeniden Dene
                  </button>
                </div>
              ) : cngChartData.length > 0 ? (
                <div data-testid="overview-cng-chart">
                  <AnnotatedCngChart
                    points={cngSeriesQuery.data?.points ?? []}
                    baselineMean={cngSeriesQuery.data?.baseline_mean ?? 38}
                    spcUcl={cngSeriesQuery.data?.spc_ucl ?? 48}
                    cusumUcl={cngSeriesQuery.data?.cusum_ucl ?? 4.5}
                    mode={cngMetricMode}
                    heightClass="h-[245px]"
                    showReadingGuide={true}
                  />
                </div>
              ) : cngVehiclesWithTx.length > 0 ? (
                /* Zaman serisi oluşmadıysa gerçek veriye dayalı dönem özeti tablosu */
                <div className="overflow-x-auto rounded-lg border border-[var(--border-default)]">
                  <table className="w-full text-xs border-collapse">
                    <thead className="surface-subtle text-[var(--text-secondary)] border-b border-[var(--border-default)]">
                      <tr>
                        <th className="px-3 py-2 text-left font-semibold">Plaka</th>
                        <th className="px-3 py-2 text-left font-semibold">Garaj</th>
                        <th className="px-3 py-2 text-right font-semibold">İkmal</th>
                        <th className="px-3 py-2 text-right font-semibold">Ort. (m³/100 km)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cngVehiclesWithTx.slice(0, 6).map((v) => (
                        <tr
                          key={v.vehicle_id}
                          className="border-b border-[var(--border-subtle)] last:border-b-0"
                        >
                          <td className="px-3 py-2 font-mono font-semibold text-[var(--text-primary)]">
                            {v.plate_number}
                          </td>
                          <td className="px-3 py-2 text-[var(--text-secondary)]">
                            {v.garage_name}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                            {formatIntegerTR(v.tx_count)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                            {formatNumberTR(v.primary_metric_value, 1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div
                  data-testid="trend-empty-cng"
                  className="h-[220px] rounded-lg surface-subtle flex flex-col items-center justify-center text-center p-6"
                >
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Seçili dönemde CNG ikmal kaydı bulunmuyor.
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    Daha geniş bir tarih aralığı seçebilir veya Motorin (L) sekmesini kontrol
                    edebilirsiniz.
                  </p>
                </div>
              )}
            </Tabs.Content>

            {/* MOTORİN Sekmesi — KM verisi bulunmadığı için yalnızca L birimi kullanılır, L/100 km türetilmez */}
            <Tabs.Content value="DIESEL" className="space-y-3 focus:outline-none">
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)] text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="overview-diesel-vehicle-select"
                    className="font-medium text-[var(--text-secondary)]"
                  >
                    Araç:
                  </label>
                  <select
                    id="overview-diesel-vehicle-select"
                    data-testid="overview-diesel-vehicle-select"
                    value={selectedDieselVehicleId ?? ''}
                    disabled={dieselVehiclesWithTx.length === 0}
                    onChange={(e) => setSelectedDieselVehicleId(Number(e.target.value))}
                    className="control-input px-2.5 py-1 text-xs font-mono"
                  >
                    {dieselVehiclesWithTx.length === 0 ? (
                      <option value="">Dönemde Motorin ikmali yok</option>
                    ) : (
                      dieselVehiclesWithTx.map((v) => (
                        <option key={v.vehicle_id} value={v.vehicle_id}>
                          {v.plate_number} ({v.garage_name} · {v.tx_count} ikmal)
                        </option>
                      ))
                    )}
                  </select>
                  {dieselWorkbenchQuery.data && (
                    <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      Dönem toplamı:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {formatNumberTR(dieselWorkbenchQuery.data.total_fuel_volume, 0)} L
                      </strong>
                    </span>
                  )}
                </div>

                <span className="text-[11px] text-[var(--text-muted)]">
                  Birim: Litre (L) · KM sayacı bulunmadığından L/100 km hesaplanmaz
                </span>
              </div>

              {dieselWorkbenchQuery.isLoading || dieselSeriesQuery.isLoading ? (
                <ChartSkeleton label="Motorin ikmal eğilimi yükleniyor" />
              ) : dieselWorkbenchQuery.isError || dieselSeriesQuery.isError ? (
                <div
                  role="alert"
                  className="rounded-lg badge-critical p-4 text-xs flex items-center justify-between gap-3"
                >
                  <span>Motorin ikmal serisi yüklenemedi.</span>
                  <button
                    type="button"
                    onClick={() => {
                      void dieselWorkbenchQuery.refetch();
                      void dieselSeriesQuery.refetch();
                    }}
                    className="btn-secondary text-xs py-1 px-2.5"
                  >
                    Yeniden Dene
                  </button>
                </div>
              ) : dieselChartData.length > 0 ? (
                <div data-testid="overview-diesel-chart">
                  <AnnotatedDieselChart
                    points={dieselSeriesQuery.data?.points ?? []}
                    medianLiters={dieselSeriesQuery.data?.median_liters ?? 190}
                    minSafeIntervalHours={dieselSeriesQuery.data?.min_safe_interval_hours ?? 6}
                    mode="volume"
                    heightClass="h-[245px]"
                    showReadingGuide={true}
                  />
                </div>
              ) : (
                <div
                  data-testid="trend-empty-diesel"
                  className="h-[220px] rounded-lg surface-subtle flex flex-col items-center justify-center text-center p-6"
                >
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    Seçili dönemde Motorin ikmal kaydı bulunmuyor.
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    Tarih filtresinden daha geniş bir dönem seçerek kayıtları görüntüleyebilirsiniz.
                  </p>
                </div>
              )}
            </Tabs.Content>
          </Tabs.Root>
        </div>

        {/* SAĞ SÜTUN (4/12 ≈ 1/3): Öncelikli Kayıtlar */}
        <div
          className="lg:col-span-4 surface-card p-4 sm:p-5 flex flex-col justify-between space-y-3"
          data-testid="overview-priority-records-card"
        >
          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">Öncelikli kayıtlar</h2>
              <p className="text-xs text-[var(--text-muted)]">Saha incelemesi önerilen kayıtlar</p>
            </div>
            {hasOverview && !priorityListLoading && (
              <span className="px-2 py-0.5 rounded text-[11px] font-mono font-semibold surface-subtle text-[var(--text-secondary)] tabular-nums">
                {prioritizedRecords.length} kayıt
              </span>
            )}
          </div>

          {priorityListLoading ? (
            <div
              aria-busy="true"
              aria-label="Öncelikli kayıtlar yükleniyor"
              className="space-y-2 py-2"
            >
              {[1, 2, 3, 4].map((idx) => (
                <div key={idx} className="h-14 rounded-lg animate-shimmer" />
              ))}
            </div>
          ) : priorityListError ? (
            <div role="alert" className="rounded-lg badge-critical p-3.5 text-xs space-y-2">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                Öncelikli kayıt listesi alınamadı.
              </div>
              <button
                type="button"
                onClick={() => {
                  void cngAnomaliesQuery.refetch();
                  void dieselAnomaliesQuery.refetch();
                }}
                className="btn-secondary text-xs py-1 px-2.5"
              >
                Yeniden Dene
              </button>
            </div>
          ) : prioritizedRecords.length === 0 ? (
            <div
              data-testid="priority-records-empty"
              className="py-10 px-4 rounded-lg surface-subtle text-center space-y-1.5"
            >
              <CheckCircle2 className="w-5 h-5 text-[var(--status-normal)] mx-auto" />
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                Seçili dönemde saha incelemesi önerilen kayıt bulunmuyor.
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Filtreye uyan olağan dışı dolum sinyali tespit edilmedi.
              </p>
            </div>
          ) : (
            <ul
              aria-label="Saha incelemesi önerilen öncelikli kayıtlar"
              className="space-y-1.5 max-h-[300px] overflow-y-auto pr-0.5"
            >
              {prioritizedRecords.map((rec) => {
                const quick = extractAnomalyQuickSummary(rec);
                const plainDiag = buildPlainAnomalyDiagnosticTR(rec);
                return (
                  <li key={`${rec.engine_type}-${rec.id}`}>
                    <button
                      type="button"
                      data-testid={`priority-record-item-${rec.id}`}
                      onClick={(e) => {
                        lastRecordTriggerRef.current = e.currentTarget;
                        setActiveRecord(rec);
                      }}
                      className="w-full text-left p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] hover:border-[var(--accent-primary)] transition space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-xs font-bold text-[var(--text-primary)] truncate">
                            {rec.plate_number}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              rec.engine_type === 'CNG' ? 'badge-cng' : 'badge-diesel'
                            }`}
                          >
                            {rec.engine_type === 'CNG' ? 'CNG' : 'Motorin'}
                          </span>
                        </span>

                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${severityBadgeClass(
                            rec.severity
                          )}`}
                        >
                          {inspectionPriorityLabelTR(rec.severity)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-primary)] font-medium">
                        <span className="truncate">{plainDiag.whatHappenedTR}</span>
                        <span className="font-mono text-[var(--text-muted)] shrink-0 inline-flex items-center gap-0.5">
                          {quick.refuelDateLabel}
                          <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      </div>

                      <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 leading-snug">
                        {plainDiag.whyRiskyPlainTR}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-muted)]">Detay için kayda tıklayın</span>
            <button
              type="button"
              onClick={handlePrimaryPriorityAction}
              className="text-xs font-semibold text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1"
            >
              <span>Öncelikli otobüsleri aç</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* 4. Kısa Bilgi Satırı + Açılabilir Veri ve Yöntem Ayrıntısı */}
      <section className="surface-card px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)] min-w-0">
            <Info className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
            <span>
              <strong className="text-[var(--text-primary)]">
                Saha incelemesi önerilen kayıtlar
              </strong>{' '}
              istatistiksel sapma sinyalleridir; saha kontrolü ve vardiya puantajıyla birlikte
              değerlendirilmelidir.
            </span>
          </div>

          <button
            type="button"
            data-testid="overview-detail-inspect-btn"
            aria-expanded={diagnosticsOpen}
            onClick={() => setDiagnosticsOpen((prev) => !prev)}
            className="btn-secondary shrink-0"
          >
            <span>{diagnosticsOpen ? 'Ayrıntıyı gizle' : 'Analiz kapsamı'}</span>
            {diagnosticsOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {diagnosticsOpen && (
          <div
            data-testid="overview-diagnostics-panel"
            className="pt-3 border-t border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-[var(--text-secondary)] animate-scene-in"
          >
            <div className="surface-subtle p-3 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">
                Mevcut Veriden Doğrulanan Sinyaller
              </div>
              <p className="leading-relaxed">
                Her otobüsün kendi geçmiş ortalamasına göre ani tüketim sıçramaları, son
                dolumlardaki kademeli artışlar, kısa aralıklı tekrarlı ikmaller, 00:00–05:00 gece
                dolumları ve istasyon emsal farkları istatistiksel olarak işaretlenir.
              </p>
            </div>
            <div className="surface-subtle p-3 space-y-1">
              <div className="font-semibold text-[var(--text-primary)]">
                Veri Kaynağı ve Kapsam Notu
              </div>
              <p className="leading-relaxed">
                Analizler yalnızca pompa dolum fişleri (hacim, tarih-saat, istasyon) ve CNG
                kilometre sayacı verilerine dayanır. Fiziksel olarak imkansız sayaç farkları
                otomatik izole edilir.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* 5. Otobüs Grupları ve Veri Merkezine Hızlı Erişim */}
      <section
        aria-label="Filo modülleri ve veri merkezi"
        className="grid grid-cols-1 md:grid-cols-3 gap-4"
      >
        {/* CNG Filosu Kartı */}
        <div className="surface-card p-4 flex flex-col justify-between space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <Gauge className="w-4 h-4 text-[var(--series-cng)]" />
                CNG Filosu
              </span>
              <span className="badge-cng px-2 py-0.5 rounded text-[11px] font-mono font-semibold tabular-nums">
                {formatNumberTR(overview?.estimated_excess_cng_m3 ?? 0, 1)} m³
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Kilometre sayacı doğrulamalı m³/100 km tüketim ve kontrol sınırı takibi.
            </p>
            <button
              type="button"
              aria-expanded={cngMethodOpen}
              onClick={() => setCngMethodOpen((p) => !p)}
              className="text-[11px] font-medium text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1"
            >
              <span>{cngMethodOpen ? 'Yöntem özetini gizle' : 'Yöntem detayı'}</span>
              {cngMethodOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
            {cngMethodOpen && (
              <p className="text-[11px] text-[var(--text-muted)] surface-subtle p-2.5 leading-relaxed">
                Shewhart 3σ, EWMA eğilim filtresi, CUSUM birikimli kayma, Robust MAD ve Isolation
                Forest modellerinin ortak uzlaşısını değerlendirir.
              </p>
            )}
          </div>

          <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-end">
            <button
              type="button"
              onClick={() => onNavigateFleet('CNG')}
              className="btn-secondary text-xs"
            >
              <span>CNG otobüslerini aç</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Motorin Filosu Kartı */}
        <div className="surface-card p-4 flex flex-col justify-between space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <Flame className="w-4 h-4 text-[var(--series-diesel)]" />
                Motorin Filosu
              </span>
              <span className="badge-diesel px-2 py-0.5 rounded text-[11px] font-mono font-semibold tabular-nums">
                {formatNumberTR(overview?.estimated_excess_diesel_liters ?? 0, 1)} L
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Dolum aralığı (Δt), gece ikmalleri ve istasyon emsal hacim karşılaştırması.
            </p>
            <button
              type="button"
              aria-expanded={dieselMethodOpen}
              onClick={() => setDieselMethodOpen((p) => !p)}
              className="text-[11px] font-medium text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1"
            >
              <span>{dieselMethodOpen ? 'Yöntem özetini gizle' : 'Yöntem detayı'}</span>
              {dieselMethodOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
            {dieselMethodOpen && (
              <p className="text-[11px] text-[var(--text-muted)] surface-subtle p-2.5 leading-relaxed">
                Kilometre verisi olmadığından Poisson dolum aralığı, 00:00–05:00 saat kontrolü, EWMA
                çekiş sıklığı ve istasyon medyan sapmasını kullanır.
              </p>
            )}
          </div>

          <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-end">
            <button
              type="button"
              onClick={() => onNavigateFleet('DIESEL')}
              className="btn-secondary text-xs"
            >
              <span>Motorin otobüslerini aç</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Veri Merkezi ve Denetim Kartı */}
        <div className="surface-card p-4 flex flex-col justify-between space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <Database className="w-4 h-4 text-[var(--accent-ink)]" />
                Veri Merkezi ve Denetim
              </span>
              <span className="badge-normal px-2 py-0.5 rounded text-[11px] font-semibold">
                %100 Muhasebe
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Excel/CSV veri aktarımı, otomatik kolon eşleştirme ve karantina satır denetimi.
            </p>
          </div>

          <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-end">
            <button
              type="button"
              data-testid="overview-open-datacenter-btn"
              onClick={() => (onNavigateDataCenter ?? onNavigateForensics)?.()}
              className="btn-secondary text-xs"
            >
              <span>Veri merkezini aç</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* ========================================================================
          RADIX DIALOG 1: ÖNCELİKLİ KAYIT DETAY PANELİ (Esc + Odak Geri Dönüşü)
          ======================================================================== */}
      <Dialog.Root
        open={Boolean(activeRecord)}
        onOpenChange={(open) => {
          if (!open) setActiveRecord(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/60 animate-backdrop-in" />
          <Dialog.Content
            data-testid="priority-record-dialog"
            onCloseAutoFocus={(e) => {
              if (lastRecordTriggerRef.current) {
                e.preventDefault();
                lastRecordTriggerRef.current.focus();
              }
            }}
            className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-2xl bg-[var(--bg-surface)] border-l border-[var(--border-default)] shadow-2xl overflow-y-auto p-5 sm:p-6 space-y-5 animate-drawer-right focus:outline-none"
          >
            {activeRecord &&
              (() => {
                const quick = extractAnomalyQuickSummary(activeRecord);
                const unitLabel = activeRecord.engine_type === 'CNG' ? 'm³' : 'L';

                return (
                  <>
                    <div className="flex items-start justify-between gap-4 pb-3 border-b border-[var(--border-default)]">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Dialog.Title className="text-lg font-bold font-mono text-[var(--text-primary)]">
                            {activeRecord.plate_number}
                          </Dialog.Title>
                          <span
                            className={`px-2 py-0.5 rounded text-xs font-semibold ${
                              activeRecord.engine_type === 'CNG' ? 'badge-cng' : 'badge-diesel'
                            }`}
                          >
                            {activeRecord.engine_type === 'CNG' ? 'CNG' : 'Motorin'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-xs font-semibold ${severityBadgeClass(
                              activeRecord.severity
                            )}`}
                          >
                            {inspectionPriorityLabelTR(activeRecord.severity)}
                          </span>
                        </div>
                        <Dialog.Description className="text-xs text-[var(--text-muted)] mt-1">
                          İkmal tarihi: {quick.refuelDateLabel} · Konum: {quick.locationText}
                        </Dialog.Description>
                      </div>

                      <Dialog.Close asChild>
                        <button
                          type="button"
                          data-testid="close-priority-dialog-btn"
                          aria-label="Detay panelini kapat"
                          className="btn-secondary p-1.5"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </Dialog.Close>
                    </div>

                    {/* İlk Bakışta 3 Temel Bilgi: Gözlenen Değer, Karşılaştırma Dayanağı, Sinyal Nedeni */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div
                        className="surface-subtle p-3.5 space-y-1"
                        data-testid="dialog-observed-value"
                      >
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                          Gözlenen Değer
                        </span>
                        <div className="text-sm font-bold font-mono text-[var(--text-primary)]">
                          {quick.observedText}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Tahmini inceleme farkı: +
                          {formatNumberTR(activeRecord.estimated_excess_fuel, 1)} {unitLabel}
                        </div>
                      </div>

                      <div
                        className="surface-subtle p-3.5 space-y-1"
                        data-testid="dialog-comparison-basis"
                      >
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                          Karşılaştırma Dayanağı
                        </span>
                        <div className="text-xs font-medium text-[var(--text-primary)] leading-relaxed">
                          {quick.comparisonText}
                        </div>
                      </div>
                    </div>

                    <div
                      className="surface-subtle p-3.5 space-y-2 text-xs"
                      data-testid="dialog-signal-reason"
                    >
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Tespit Gerekçesi
                      </div>
                      <p className="text-[var(--text-primary)] font-medium leading-relaxed">
                        {quick.reasonText}
                      </p>
                    </div>

                    {/* Doğrudan İlgili Araca veya Kayda Ulaşım Aksiyonları */}
                    <div className="flex flex-wrap items-center gap-2.5">
                      {onOpenVehicleDossier && (
                        <button
                          type="button"
                          data-testid="dialog-open-vehicle-dossier"
                          onClick={() => {
                            const vid = activeRecord.vehicle_id;
                            setActiveRecord(null);
                            onOpenVehicleDossier(vid);
                          }}
                          className="btn-primary"
                        >
                          <Bus className="w-3.5 h-3.5" />
                          <span>Aracın analiz kartını aç</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="dialog-open-anomaly-workbench"
                        onClick={() => {
                          const fuel = activeRecord.engine_type;
                          const vid = activeRecord.vehicle_id;
                          setActiveRecord(null);
                          onNavigateAnomaly(fuel, vid);
                        }}
                        className="btn-secondary"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Otobüs analizine git</span>
                      </button>
                    </div>

                    {/* Detaylı Etki Terazisi & Matematiksel Kanıt */}
                    <ShapInspectorCard anomaly={activeRecord} unitLabel={unitLabel} />
                  </>
                );
              })()}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* ========================================================================
          RADIX DIALOG 2: VERİ GÜVENİLİRLİĞİ DAYANAĞI VE HARİÇ TUTULAN KAYITLAR
          ======================================================================== */}
      <Dialog.Root open={qualityDialogOpen} onOpenChange={setQualityDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/60 animate-backdrop-in" />
          <Dialog.Content
            data-testid="quality-basis-dialog"
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-lg surface-popover p-5 space-y-4 focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <Dialog.Title className="text-base font-bold text-[var(--text-primary)]">
                  Veri Güvenilirliği Dayanağı
                </Dialog.Title>
                <Dialog.Description className="text-xs text-[var(--text-muted)] mt-0.5">
                  Analize dahil edilen ve hariç tutulan ikmal kayıtlarının özeti
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button type="button" aria-label="Pencereyi kapat" className="btn-secondary p-1.5">
                  <X className="w-4 h-4" />
                </button>
              </Dialog.Close>
            </div>

            <div className="space-y-2.5 text-xs text-[var(--text-secondary)]">
              <div className="surface-subtle p-3 flex items-center justify-between">
                <span>Ortalama Veri Kalite Puanı</span>
                <strong className="font-mono text-sm text-[var(--text-primary)]">
                  %{formatNumberTR(overview?.avg_data_quality_score ?? null, 1)}
                </strong>
              </div>
              <div className="surface-subtle p-3 flex items-center justify-between">
                <span>Şema / Doğrulama Nedeniyle Reddedilen Kayıt</span>
                <strong className="font-mono text-[var(--text-primary)]">
                  {formatIntegerTR(overview?.quarantined_rejected ?? 0)} kayıt
                </strong>
              </div>
              <div className="surface-subtle p-3 flex items-center justify-between">
                <span>Geriye Düşen / Sıçrayan KM Sayaç İzolasyonu</span>
                <strong className="font-mono text-[var(--text-primary)]">
                  {formatIntegerTR(overview?.quarantined_isolated_warnings ?? 0)} kayıt
                </strong>
              </div>
              <div className="surface-subtle p-3 flex items-center justify-between">
                <span>Mükerrer Plaka Mutabakatı</span>
                <strong className="font-mono text-[var(--text-primary)]">
                  {formatIntegerTR(overview?.duplicate_plates_reconciled ?? 0)} araç
                </strong>
              </div>
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed pt-1">
                Not: Negatif/bozuk miktarlı satırlar reddedilir; geriye düşen veya aşırı kısa
                mesafeli sayaç adımları yanlış tüketim sinyali üretmemesi için tüketim hesabından
                izole edilir.
              </p>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* ========================================================================
          RADIX DIALOG 3: TAHMİNİ TUTAR HESAPLAMA VE BİRİM FİYAT SİMÜLATÖRÜ
          ======================================================================== */}
      <Dialog.Root open={costDialogOpen} onOpenChange={setCostDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/60 animate-backdrop-in" />
          <Dialog.Content
            data-testid="cost-simulator-dialog"
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[94vw] max-w-xl surface-popover p-5 space-y-4 focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <Dialog.Title className="text-base font-bold text-[var(--text-primary)]">
                  İncelenecek Tahmini Tutar Hesaplaması
                </Dialog.Title>
                <Dialog.Description className="text-xs text-[var(--text-muted)] mt-0.5">
                  Olağan üstü yakıt farklarının güncel ihale/pompa birim fiyatlarıyla tahmini TL
                  karşılığı
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Hesaplama penceresini kapat"
                  className="btn-secondary p-1.5"
                >
                  <X className="w-4 h-4" />
                </button>
              </Dialog.Close>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="surface-subtle p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="cng-price-input"
                    className="font-semibold text-[var(--text-primary)]"
                  >
                    CNG Birim Fiyatı (₺ / m³)
                  </label>
                  <input
                    id="cng-price-input"
                    aria-label="CNG Birim Fiyatı (₺ / m³)"
                    type="number"
                    step="0.5"
                    min={0}
                    value={cngPrice}
                    onChange={(e) => onCngPriceChange(Math.max(0, Number(e.target.value)))}
                    className="w-24 control-input px-2 py-1 font-mono text-xs text-right font-bold"
                  />
                </div>
                <input
                  type="range"
                  aria-label="CNG Fiyat Kaydırıcı"
                  min={5}
                  max={75}
                  step={0.5}
                  value={Math.min(75, cngPrice)}
                  onChange={(e) => onCngPriceChange(Number(e.target.value))}
                  className="w-full accent-teal-700 cursor-pointer"
                />
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                  <span>
                    Tahmini fark: {formatNumberTR(overview?.estimated_excess_cng_m3 ?? 0, 1)} m³
                  </span>
                  <strong className="text-[var(--text-primary)]">
                    {formatCurrencyTR(cngRiskTL)}
                  </strong>
                </div>
              </div>

              <div className="surface-subtle p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="diesel-price-input"
                    className="font-semibold text-[var(--text-primary)]"
                  >
                    Motorin Birim Fiyatı (₺ / Litre)
                  </label>
                  <input
                    id="diesel-price-input"
                    aria-label="Motorin Birim Fiyatı (₺ / Litre)"
                    type="number"
                    step="0.5"
                    min={0}
                    value={dieselPrice}
                    onChange={(e) => onDieselPriceChange(Math.max(0, Number(e.target.value)))}
                    className="w-24 control-input px-2 py-1 font-mono text-xs text-right font-bold"
                  />
                </div>
                <input
                  type="range"
                  aria-label="Motorin Fiyat Kaydırıcı"
                  min={15}
                  max={95}
                  step={0.5}
                  value={Math.min(95, dieselPrice)}
                  onChange={(e) => onDieselPriceChange(Number(e.target.value))}
                  className="w-full accent-teal-700 cursor-pointer"
                />
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                  <span>
                    Tahmini fark: {formatNumberTR(overview?.estimated_excess_diesel_liters ?? 0, 1)}{' '}
                    L
                  </span>
                  <strong className="text-[var(--text-primary)]">
                    {formatCurrencyTR(dieselRiskTL)}
                  </strong>
                </div>
              </div>
            </div>

            {(totalRiskTL ?? 0) > 0 && (
              <div className="space-y-1.5" data-testid="budget-split-bar">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="font-semibold text-[var(--text-primary)]">
                    CNG Payı: %{Math.round((cngRiskTL / (totalRiskTL || 1)) * 100)}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Toplam Tahmin: ~{formatCurrencyTR(totalRiskTL)}
                  </span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    Motorin Payı: %{Math.round((dieselRiskTL / (totalRiskTL || 1)) * 100)}
                  </span>
                </div>
                <div className="h-2 w-full rounded surface-subtle overflow-hidden flex">
                  <div
                    style={{ width: `${(cngRiskTL / (totalRiskTL || 1)) * 100}%` }}
                    className="h-full bg-[var(--series-cng)]"
                  />
                  <div className="h-full flex-1 bg-[var(--series-diesel)]" />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
              <span>Formül: (Fazla CNG m³ × Birim Fiyat) + (Fazla Motorin L × Birim Fiyat)</span>
              <button
                type="button"
                onClick={() => {
                  onCngPriceChange(28.5);
                  onDieselPriceChange(42.0);
                }}
                className="btn-secondary text-xs py-1 px-2.5"
              >
                <RotateCcw className="w-3 h-3" /> Varsayılan Fiyatlar
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
