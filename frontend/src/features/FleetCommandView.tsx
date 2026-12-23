import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  Activity,
  ArrowUpRight,
  Bus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Flame,
  Gauge,
  HelpCircle,
  Info,
  LayoutGrid,
  List,
  Printer,
  Route,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiClient } from '../api/client';
import type { FleetCommandVehicle, FuelType } from '../api/types';
import { AnnotatedCngChart, AnnotatedDieselChart } from '../components/AnnotatedCharts';
import { VirtualDataTable } from '../components/VirtualDataTable';
import { printVehicleInspectionSheet } from '../lib/exportUtils';
import {
  BUS_STATUS_GUIDE_TR,
  CNG_DETECTORS,
  DIESEL_DETECTORS,
  buildBusPlainReasonLineTR,
  formatNumberTR,
  getBusPlainTagsTR,
  humanizeInspectionReasonTR,
} from '../lib/formatters';
import { useTheme } from '../lib/ThemeContext';
import { useTimeFilter } from '../lib/TimeFilterContext';

interface FleetCommandViewProps {
  initialFuelFilter?: 'ALL' | FuelType;
  initialStatusFilter?: StatusFilter;
  initialDossierVehicleId?: number | null;
  focusKey?: number;
  onOpenAnomalyForFuel?: (fuel: FuelType, vehicleId?: number) => void;
  onOpenDataCenter: () => void;
}

type StatusFilter = 'ALL' | 'INSPECTION_RECOMMENDED' | 'WATCHLIST' | 'NORMAL';
type SortKey = 'RISK' | 'VOLUME' | 'EFFICIENCY' | 'PLATE';

function MicroMetricBar({
  value,
  max,
  colorCss,
}: {
  value: number;
  max: number;
  colorCss: string;
}): React.ReactElement {
  const pct = max > 0 ? Math.min(100, Math.max(6, (value / max) * 100)) : 8;
  return (
    <div className="w-20 h-1.5 rounded-full bg-[var(--bg-muted)] overflow-hidden ml-auto mt-1">
      <div
        className="h-full rounded-full transition-all"
        style={{ width: `${pct}%`, backgroundColor: colorCss }}
      />
    </div>
  );
}

function statusMetaTR(status: FleetCommandVehicle['inspection_status']): {
  label: string;
  badgeClass: string;
  barColor: string;
  isRisky: boolean;
} {
  if (status === 'INSPECTION_RECOMMENDED') {
    return {
      label: 'İnceleme Önerisi',
      badgeClass: 'badge-critical',
      barColor: 'var(--status-critical)',
      isRisky: true,
    };
  }
  if (status === 'WATCHLIST') {
    return {
      label: 'Önleyici İzleme',
      badgeClass: 'badge-bus-safe',
      barColor: 'var(--bus-safe-accent)',
      isRisky: false,
    };
  }
  return {
    label: 'Normal Seyir',
    badgeClass: 'badge-bus-safe',
    barColor: 'var(--bus-safe-accent)',
    isRisky: false,
  };
}

export function FleetCommandView({
  initialFuelFilter = 'ALL',
  initialStatusFilter = 'ALL',
  initialDossierVehicleId = null,
  focusKey = 0,
  onOpenDataCenter,
}: FleetCommandViewProps): React.ReactElement {
  const { timeWindow, activeRangeLabelTR } = useTimeFilter();
  const { chartPalette } = useTheme();

  const [search, setSearch] = useState('');
  const [fuelFilter, setFuelFilter] = useState<'ALL' | FuelType>(initialFuelFilter);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialStatusFilter);
  const [garageFilter, setGarageFilter] = useState<string>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('RISK');
  const [layoutMode, setLayoutMode] = useState<'table' | 'grid'>(() => {
    if (typeof window === 'undefined') return 'table';
    try {
      return window.localStorage.getItem('fuel_fleet_layout_mode') === 'grid' ? 'grid' : 'table';
    } catch {
      return 'table';
    }
  });
  const [visibleCardCount, setVisibleCardCount] = useState<number>(60);
  const [selectedVehicleId, setSelectedVehicleId] = useState<number | null>(
    initialDossierVehicleId
  );
  const [dossierTab, setDossierTab] = useState<'overview' | 'refuels' | 'operations'>('overview');
  const [cngChartMode, setCngChartMode] = useState<'consumption' | 'cusum'>('consumption');
  const [dieselChartMode, setDieselChartMode] = useState<'volume' | 'interval'>('volume');
  const [riskGuideOpen, setRiskGuideOpen] = useState(false);
  const [techDetailsOpen, setTechDetailsOpen] = useState(false);

  useEffect(() => {
    setFuelFilter(initialFuelFilter);
  }, [initialFuelFilter, focusKey]);

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter, focusKey]);

  useEffect(() => {
    setVisibleCardCount(60);
  }, [fuelFilter, statusFilter, garageFilter, search, sortKey]);

  const handleChangeLayoutMode = (mode: 'table' | 'grid'): void => {
    setLayoutMode(mode);
    try {
      window.localStorage.setItem('fuel_fleet_layout_mode', mode);
    } catch {
      // depolama hatalarını yok say
    }
  };

  useEffect(() => {
    if (initialDossierVehicleId) {
      setSelectedVehicleId(initialDossierVehicleId);
      setDossierTab('overview');
    }
  }, [initialDossierVehicleId, focusKey]);

  useEffect(() => {
    setTechDetailsOpen(false);
  }, [selectedVehicleId]);

  useEffect(() => {
    if (!selectedVehicleId) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setSelectedVehicleId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedVehicleId]);

  const commandQuery = useQuery({
    queryKey: ['fleet-command-center', timeWindow.startDate ?? 'ALL', timeWindow.endDate ?? 'ALL'],
    queryFn: () => apiClient.getFleetCommandCenter(timeWindow),
  });

  const dossierQuery = useQuery({
    queryKey: [
      'vehicle-360-dossier',
      selectedVehicleId,
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () => apiClient.getVehicle360Dossier(selectedVehicleId!, timeWindow),
    enabled: selectedVehicleId !== null,
  });

  const cmd = commandQuery.data;
  const allItems = useMemo(() => cmd?.items ?? [], [cmd]);

  const selectedVehicleFuel = useMemo<FuelType | null>(() => {
    if (dossierQuery.data?.vehicle?.fuel_type) return dossierQuery.data.vehicle.fuel_type;
    if (selectedVehicleId === null) return null;
    return allItems.find((v) => v.vehicle_id === selectedVehicleId)?.fuel_type ?? null;
  }, [dossierQuery.data, selectedVehicleId, allItems]);

  const cngSeriesQuery = useQuery({
    queryKey: [
      'fleet-cng-series',
      selectedVehicleId,
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () => apiClient.getCngSpcSeries(selectedVehicleId!, timeWindow),
    enabled: selectedVehicleId !== null && selectedVehicleFuel === 'CNG',
  });

  const dieselSeriesQuery = useQuery({
    queryKey: [
      'fleet-diesel-series',
      selectedVehicleId,
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () => apiClient.getDieselTimelineSeries(selectedVehicleId!, timeWindow),
    enabled: selectedVehicleId !== null && selectedVehicleFuel === 'DIESEL',
  });

  const fleetMaxMetrics = useMemo(() => {
    let maxCngVol = 1;
    let maxDieselVol = 1;
    let maxCngEff = 1;
    for (const it of allItems) {
      if (it.fuel_type === 'CNG') {
        if (it.total_fuel_volume > maxCngVol) maxCngVol = it.total_fuel_volume;
        if ((it.fuel_per_100km_operational ?? 0) > maxCngEff) {
          maxCngEff = it.fuel_per_100km_operational ?? 1;
        }
      } else if (it.total_fuel_volume > maxDieselVol) {
        maxDieselVol = it.total_fuel_volume;
      }
    }
    return { maxCngVol, maxDieselVol, maxCngEff };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toUpperCase();
    const list = allItems.filter((item) => {
      if (fuelFilter !== 'ALL' && item.fuel_type !== fuelFilter) return false;
      if (statusFilter !== 'ALL' && item.inspection_status !== statusFilter) return false;
      if (garageFilter !== 'ALL' && item.current_garage !== garageFilter) return false;
      if (q) {
        const hay =
          `${item.plate_number} ${item.brand} ${item.model} ${item.current_garage} ${item.stations_visited}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const statusPrio: Record<string, number> = {
      INSPECTION_RECOMMENDED: 2,
      WATCHLIST: 1,
      NORMAL: 0,
    };

    return [...list].sort((a, b) => {
      if (sortKey === 'VOLUME') return b.total_fuel_volume - a.total_fuel_volume;
      if (sortKey === 'EFFICIENCY') {
        return (b.fuel_per_100km_operational ?? 0) - (a.fuel_per_100km_operational ?? 0);
      }
      if (sortKey === 'PLATE') return a.plate_number.localeCompare(b.plate_number, 'tr');
      const sp = (statusPrio[b.inspection_status] ?? 0) - (statusPrio[a.inspection_status] ?? 0);
      if (sp !== 0) return sp;
      if (b.consensus_score_pct !== a.consensus_score_pct) {
        return b.consensus_score_pct - a.consensus_score_pct;
      }
      return b.total_fuel_volume - a.total_fuel_volume;
    });
  }, [allItems, fuelFilter, statusFilter, garageFilter, search, sortKey]);

  const columns = useMemo<ColumnDef<FleetCommandVehicle, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_number',
        header: 'Plaka ve Araç',
        cell: (info) => {
          const r = info.row.original;
          return (
            <div>
              <div className="font-mono font-bold text-[var(--text-primary)] text-xs tracking-wide">
                {r.plate_number}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {r.brand} · {r.model}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'fuel_type',
        header: 'Yakıt ve Garaj',
        cell: (info) => {
          const r = info.row.original;
          const isCng = r.fuel_type === 'CNG';
          return (
            <div className="space-y-0.5">
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  isCng ? 'badge-cng' : 'badge-diesel'
                }`}
              >
                {isCng ? <Gauge className="w-3 h-3" /> : <Flame className="w-3 h-3" />}
                {isCng ? 'CNG' : 'Motorin'}
              </span>
              <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[140px]">
                {r.current_garage}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'total_fuel_volume',
        header: 'Toplam İkmal',
        meta: { align: 'right' },
        cell: (info) => {
          const r = info.row.original;
          const isCng = r.fuel_type === 'CNG';
          return (
            <div className="text-right">
              <div className="font-mono font-bold text-[var(--text-primary)] text-xs">
                {formatNumberTR(r.total_fuel_volume, 1)} {r.fuel_unit}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">{r.tx_count} dolum fişi</div>
              <MicroMetricBar
                value={r.total_fuel_volume}
                max={isCng ? fleetMaxMetrics.maxCngVol : fleetMaxMetrics.maxDieselVol}
                colorCss={isCng ? 'var(--series-cng)' : 'var(--series-diesel)'}
              />
            </div>
          );
        },
      },
      {
        id: 'efficiency',
        header: 'Birim Tüketim / Sayaç',
        meta: { align: 'right' },
        cell: (info) => {
          const r = info.row.original;
          const isCng = r.fuel_type === 'CNG';
          return (
            <div className="text-right">
              {isCng && r.fuel_per_100km_operational !== null ? (
                <>
                  <div className="font-mono font-semibold text-[var(--text-primary)] text-xs">
                    {formatNumberTR(r.fuel_per_100km_operational, 1)} m³/100km
                  </div>
                  <MicroMetricBar
                    value={r.fuel_per_100km_operational}
                    max={fleetMaxMetrics.maxCngEff}
                    colorCss={
                      r.inspection_status === 'INSPECTION_RECOMMENDED'
                        ? 'var(--status-critical)'
                        : 'var(--bus-safe-accent)'
                    }
                  />
                </>
              ) : (
                <div className="font-mono text-[var(--text-secondary)] text-xs">
                  Ort. Δt: {formatNumberTR(r.avg_primary_metric, 1)} sa
                </div>
              )}
              <div className="text-[11px] text-[var(--text-muted)] font-mono mt-0.5">
                {r.latest_odometer_km
                  ? `${Math.round(r.latest_odometer_km).toLocaleString('tr-TR')} km`
                  : r.stations_visited || 'Sayaçsız'}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'consensus_score_pct',
        header: 'Risk Durumu',
        cell: (info) => {
          const r = info.row.original;
          const st = statusMetaTR(r.inspection_status);
          const tags = getBusPlainTagsTR(r.distinct_algorithms, 2);
          const subtext =
            r.inspection_status === 'NORMAL'
              ? 'Olağan yakıt seyri'
              : tags.length > 0
                ? `${tags.join(' · ')}${
                    r.excess_fuel > 0
                      ? ` · +${formatNumberTR(r.excess_fuel, 0)} ${r.fuel_unit}`
                      : ''
                  }`
                : buildBusPlainReasonLineTR(r);
          return (
            <div className="space-y-0.5 min-w-[160px]">
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${st.badgeClass}`}>
                  {st.label}
                </span>
                <span className="font-mono text-[11px] font-bold text-[var(--text-secondary)]">
                  %{formatNumberTR(r.consensus_score_pct, 0)}
                </span>
              </div>
              <div className="w-full h-1 rounded-full bg-[var(--bg-muted)] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.max(8, r.consensus_score_pct || 8)}%`,
                    backgroundColor: st.barColor,
                  }}
                />
              </div>
              <div
                title={subtext}
                className="text-[10px] text-[var(--text-secondary)] truncate max-w-[230px]"
              >
                {subtext}
              </div>
            </div>
          );
        },
      },
      {
        id: 'inspect_action',
        header: 'Analiz',
        cell: (info) => {
          const r = info.row.original;
          return (
            <button
              type="button"
              data-testid={`fleet-inspect-btn-${r.vehicle_id}`}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedVehicleId(r.vehicle_id);
                setDossierTab('overview');
              }}
              className="btn-secondary"
            >
              <Eye className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
              <span>İncele</span>
            </button>
          );
        },
      },
    ],
    [fleetMaxMetrics]
  );

  const dossier = dossierQuery.data;
  const activeBus = dossier?.vehicle;
  const activeDetectors = activeBus?.fuel_type === 'CNG' ? CNG_DETECTORS : DIESEL_DETECTORS;

  return (
    <div className="space-y-5">
      {/* Üst Başlık */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">Otobüsler</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Tüm otobüsleri, CNG ve Motorin gruplarını liste ya da kart düzeninde görüntüleyin; tek
            tıkla araç analiz kartını açın.
          </p>
        </div>

        <button type="button" onClick={onOpenDataCenter} className="btn-secondary">
          <span>Veri Merkezi ve Denetim</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* 3 Kompakt Özet Kartı */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="surface-card p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Aktif Filo Dağılımı</span>
            <Bus className="w-4 h-4 text-[var(--accent-ink)]" />
          </div>
          <div className="text-2xl font-extrabold text-[var(--text-primary)] mt-1.5 tabular-nums">
            {(cmd?.total_vehicles ?? 0).toLocaleString('tr-TR')} Otobüs
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="w-full h-1.5 rounded-full bg-[var(--bg-muted)] overflow-hidden flex">
              <div
                style={{
                  backgroundColor: 'var(--series-cng)',
                  width: `${
                    cmd && cmd.total_vehicles > 0
                      ? (cmd.cng_vehicles / cmd.total_vehicles) * 100
                      : 50
                  }%`,
                }}
                className="h-full"
              />
              <div style={{ backgroundColor: 'var(--series-diesel)' }} className="h-full flex-1" />
            </div>
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-[var(--series-cng)]">{cmd?.cng_vehicles ?? 0} CNG</span>
              <span className="text-[var(--series-diesel)]">
                {cmd?.diesel_vehicles ?? 0} Motorin
              </span>
            </div>
          </div>
        </div>

        <div className="surface-card p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[var(--status-critical)]" />
              <span>Araç Risk Sınıflandırması</span>
            </span>
            <button
              type="button"
              data-testid="risk-guide-toggle"
              aria-expanded={riskGuideOpen}
              onClick={() => setRiskGuideOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-ink)] hover:underline"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Nasıl belirleniyor?</span>
            </button>
          </div>
          <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
            <button
              type="button"
              title="Son 14 günde birden fazla kontrolün uyardığı veya tekrarlayan fazla yakıt / olağan dışı dolum görülen otobüsler"
              onClick={() =>
                setStatusFilter((s) =>
                  s === 'INSPECTION_RECOMMENDED' ? 'ALL' : 'INSPECTION_RECOMMENDED'
                )
              }
              className={`rounded-lg p-2 transition border ${
                statusFilter === 'INSPECTION_RECOMMENDED'
                  ? 'badge-critical'
                  : 'surface-subtle hover:border-[var(--status-critical-border)]'
              }`}
            >
              <div className="text-lg font-extrabold text-[var(--status-critical-fg)] tabular-nums">
                {cmd?.inspection_recommended_count ?? 0}
              </div>
              <div className="text-[10px] font-semibold text-[var(--text-secondary)]">İnceleme</div>
            </button>
            <button
              type="button"
              title="Tekil veya eski tarihli sınırlı sapma görülen, acil servis gerektirmeyen takip listesi"
              onClick={() => setStatusFilter((s) => (s === 'WATCHLIST' ? 'ALL' : 'WATCHLIST'))}
              className={`rounded-lg p-2 transition border ${
                statusFilter === 'WATCHLIST'
                  ? 'badge-bus-safe'
                  : 'surface-subtle hover:border-[var(--bus-safe-border)]'
              }`}
            >
              <div className="text-lg font-extrabold text-[var(--bus-safe-fg)] tabular-nums">
                {cmd?.watchlist_count ?? 0}
              </div>
              <div className="text-[10px] font-semibold text-[var(--text-secondary)]">İzlemede</div>
            </button>
            <button
              type="button"
              title="Yakıt tüketimi ve dolum düzeni kendi geçmişi ve filo ile uyumlu otobüsler"
              onClick={() => setStatusFilter((s) => (s === 'NORMAL' ? 'ALL' : 'NORMAL'))}
              className={`rounded-lg p-2 transition border ${
                statusFilter === 'NORMAL'
                  ? 'badge-bus-safe'
                  : 'surface-subtle hover:border-[var(--bus-safe-border)]'
              }`}
            >
              <div className="text-lg font-extrabold text-[var(--bus-safe-fg)] tabular-nums">
                {cmd?.normal_count ?? 0}
              </div>
              <div className="text-[10px] font-semibold text-[var(--text-secondary)]">Normal</div>
            </button>
          </div>
        </div>

        <div className="surface-card p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Toplam Yakıt Hacmi</span>
            <Flame className="w-4 h-4 text-[var(--series-diesel)]" />
          </div>
          <div className="mt-2 space-y-1.5">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-[var(--text-secondary)]">CNG:</span>
              <span className="font-mono text-sm font-bold text-[var(--series-cng)]">
                {formatNumberTR(cmd?.total_cng_volume_m3 ?? 0, 0)} m³
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-[var(--text-secondary)]">Motorin:</span>
              <span className="font-mono text-sm font-bold text-[var(--series-diesel)]">
                {formatNumberTR(cmd?.total_diesel_volume_liters ?? 0, 0)} L
              </span>
            </div>
          </div>
          <div className="mt-2 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
            {cmd?.garages.length ?? 0} garaj · {filteredItems.length} otobüs gösteriliyor
          </div>
        </div>
      </div>

      {/* Açılır Risk & Durum Rehberi ("Nasıl belirleniyor?") */}
      {riskGuideOpen && (
        <div
          data-testid="risk-guide-panel"
          className="surface-card p-4 space-y-3 border border-[var(--border-default)]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
              <Info className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
              <span>Otobüs Risk Durumları ve Kriterleri Nasıl Belirlenir?</span>
            </div>
            <button
              type="button"
              onClick={() => setRiskGuideOpen(false)}
              className="text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1"
            >
              <span>Kapat</span>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {BUS_STATUS_GUIDE_TR.map((item) => (
              <div
                key={item.status}
                className={`rounded-lg p-3 border space-y-1.5 ${
                  item.isRisky
                    ? 'border-[var(--status-critical-border)] bg-[var(--bus-risky-bg)]'
                    : 'border-[var(--bus-safe-border)] bg-[var(--bus-safe-bg)]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      item.isRisky ? 'bg-[var(--status-critical)]' : 'bg-[var(--bus-safe-accent)]'
                    }`}
                  />
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      item.isRisky ? 'badge-critical' : 'badge-bus-safe'
                    }`}
                  >
                    {item.title}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-primary)] leading-relaxed">
                  {item.summaryTR}
                </p>
                <p className="text-[11px] text-[var(--text-secondary)] font-medium leading-relaxed">
                  {item.actionHintTR}
                </p>
              </div>
            ))}
          </div>

          <div className="surface-subtle p-3 rounded-lg space-y-2">
            <div className="text-[11px] font-bold text-[var(--text-primary)]">
              Otobüsler Neye Göre Riskli Sayılır?
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] text-[var(--text-secondary)] leading-relaxed">
              <div>
                <strong className="text-[var(--series-cng)]">CNG (Sayaçlı): </strong>
                Kendi geçmişine göre ani tüketim sıçraması (yarım dolum/basınç dengeleme filtreli),
                filo mevsim dalgasından arındırılmış kademeli/kalıcı artış, aynı model emsallere
                göre kronik fazla tüketim ve mesafe–yakıt uyumsuzluğu saptandığında uyarır.
              </div>
              <div>
                <strong className="text-[var(--series-diesel)]">Motorin (Pompa Saatli): </strong>
                Aracın kendi fiziksel depo kapasitesini aşan tekil/ardışık dolum, normal seferde
                depo bitmeden (&lt; 6 saat) peş peşe yüksek alım, aracın kendi geçmişine göre
                sıklaşan çekiş hızı ve gece (00:00–05:00) doğrulama sinyali değerlendirilir.{' '}
                <span className="italic">
                  (Başka otobüsün tek dolum litresiyle kıyaslama yapılmaz.)
                </span>
              </div>
            </div>
            <div className="pt-1.5 border-t border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)]">
              <strong>Şeffaflık Notu:</strong> Analiz eldeki yakıt hacmi, tarih-saat, araç modeli
              ve (CNG&apos;de) kilometre sayacına dayanır; motorinde kilometre ve hat/yokuş verisi
              olmadığı için L/100 km verimliliği hesaplanmaz.
            </div>
          </div>
        </div>
      )}

      {/* Filtre, Yakıt Tipi Sekmeleri ve Liste/Kartlar Geçiş Çubuğu */}
      <div className="surface-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Plaka, marka, model veya garaj ara..."
              className="w-full control-input pl-9 pr-3 py-1.5 text-xs focus:outline-none"
            />
          </div>

          {/* Tümü / CNG / Motorin Sekmeleri */}
          <div
            role="tablist"
            aria-label="Otobüs yakıt tipi filtresi"
            className="inline-flex p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)]"
          >
            {(
              [
                { key: 'ALL', label: 'Tümü', testId: 'fleet-fuel-all' },
                { key: 'CNG', label: 'CNG', testId: 'fleet-fuel-cng' },
                { key: 'DIESEL', label: 'Motorin', testId: 'fleet-fuel-diesel' },
              ] as const
            ).map((tab) => {
              const active = fuelFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={tab.testId}
                  onClick={() => setFuelFilter(tab.key)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition ${
                    active
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <select
            aria-label="Durum Filtresi"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="control-input px-2.5 py-1.5 text-xs focus:outline-none"
          >
            <option value="ALL">Tüm Durumlar</option>
            <option value="INSPECTION_RECOMMENDED">İnceleme Önerisi</option>
            <option value="WATCHLIST">Önleyici İzleme</option>
            <option value="NORMAL">Normal Seyir</option>
          </select>

          {(cmd?.garages.length ?? 0) > 1 && (
            <select
              aria-label="Garaj Filtresi"
              value={garageFilter}
              onChange={(e) => setGarageFilter(e.target.value)}
              className="control-input px-2.5 py-1.5 text-xs focus:outline-none"
            >
              <option value="ALL">Tüm Garajlar ({cmd?.garages.length})</option>
              {cmd?.garages.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Sıralama Ölçütü"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            className="control-input px-2.5 py-1.5 text-xs focus:outline-none"
          >
            <option value="RISK">Sırala: Risk Öncelikli</option>
            <option value="VOLUME">Sırala: Toplam Yakıt</option>
            <option value="EFFICIENCY">Sırala: Birim Tüketim</option>
            <option value="PLATE">Sırala: Plaka (A-Z)</option>
          </select>

          {/* Liste ↔ Kartlar Görünüm Seçici */}
          <div
            role="group"
            aria-label="Görünüm şekli"
            className="inline-flex p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)]"
          >
            <button
              type="button"
              data-testid="fleet-layout-table"
              aria-pressed={layoutMode === 'table'}
              onClick={() => handleChangeLayoutMode('table')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition ${
                layoutMode === 'table'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Liste</span>
            </button>
            <button
              type="button"
              data-testid="fleet-layout-grid"
              aria-pressed={layoutMode === 'grid'}
              onClick={() => handleChangeLayoutMode('grid')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition ${
                layoutMode === 'grid'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Kartlar</span>
            </button>
          </div>
        </div>
      </div>

      {/* Aktif Filtre Özeti ve Tek Tıkla Sıfırlama */}
      {(statusFilter !== 'ALL' || garageFilter !== 'ALL' || search.trim() !== '') && (
        <div
          data-testid="fleet-active-filters"
          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg surface-subtle text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[var(--text-muted)] font-medium">Aktif Filtre:</span>
            {statusFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className="badge-critical px-2 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
              >
                <span>
                  {statusFilter === 'INSPECTION_RECOMMENDED'
                    ? 'İnceleme Önerisi'
                    : statusFilter === 'WATCHLIST'
                      ? 'Önleyici İzleme'
                      : 'Normal Seyir'}
                </span>
                <X className="w-3 h-3" />
              </button>
            )}
            {garageFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setGarageFilter('ALL')}
                className="surface-card px-2 py-0.5 rounded-full text-[11px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1"
              >
                <span>Garaj: {garageFilter}</span>
                <X className="w-3 h-3" />
              </button>
            )}
            {search.trim() !== '' && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="surface-card px-2 py-0.5 rounded-full text-[11px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1"
              >
                <span>Arama: &ldquo;{search.trim()}&rdquo;</span>
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            data-testid="fleet-clear-filters-btn"
            onClick={() => {
              setStatusFilter('ALL');
              setGarageFilter('ALL');
              setSearch('');
            }}
            className="text-[11px] font-semibold text-[var(--accent-ink)] hover:underline"
          >
            Filtreleri Temizle
          </button>
        </div>
      )}

      {/* Görünüm 1: Liste Tablosu (Riskli = Kırmızı vurgu, Diğerleri = Sakin Mavi vurgu) */}
      {layoutMode === 'table' && (
        <VirtualDataTable
          data={filteredItems}
          columns={columns}
          heightPx={540}
          rowHeightPx={64}
          exportFileName={`otobusler_${fuelFilter.toLowerCase()}.csv`}
          emptyMessage="Seçili kriterlere uyan otobüs bulunamadı."
          selectedRowPredicate={(row) => row.vehicle_id === selectedVehicleId}
          rowClassName={(row) =>
            row.inspection_status === 'INSPECTION_RECOMMENDED' ? 'bus-row-risky' : 'bus-row-safe'
          }
          onRowClick={(row) => {
            setSelectedVehicleId(row.vehicle_id);
            setDossierTab('overview');
          }}
        />
      )}

      {/* Görünüm 2: Kartlar Izgarası (Riskli = Kırmızı kart, Diğerleri = Mavi kart) */}
      {layoutMode === 'grid' && (
        <div
          data-testid="fleet-cards-grid"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
        >
          {filteredItems.slice(0, visibleCardCount).map((bus) => {
            const st = statusMetaTR(bus.inspection_status);
            const isCng = bus.fuel_type === 'CNG';
            return (
              <div
                key={bus.vehicle_id}
                data-testid={`fleet-card-${bus.vehicle_id}`}
                data-risk={st.isRisky ? 'risky' : 'safe'}
                onClick={() => {
                  setSelectedVehicleId(bus.vehicle_id);
                  setDossierTab('overview');
                }}
                className={`${
                  st.isRisky ? 'bus-card-risky' : 'bus-card-safe'
                } p-4 flex flex-col justify-between space-y-3 cursor-pointer hover:brightness-[0.98] transition`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-base text-[var(--text-primary)]">
                          {bus.plate_number}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            isCng ? 'badge-cng' : 'badge-diesel'
                          }`}
                        >
                          {isCng ? 'CNG' : 'Motorin'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {bus.brand} · {bus.model} · {bus.current_garage}
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${st.badgeClass}`}
                    >
                      {st.label}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="surface-subtle p-2.5">
                      <div className="text-[10px] text-[var(--text-muted)]">Birim Ölçüt</div>
                      <div className="font-mono font-bold text-[var(--text-primary)] mt-0.5">
                        {isCng && bus.fuel_per_100km_operational !== null
                          ? `${formatNumberTR(bus.fuel_per_100km_operational, 1)} m³`
                          : `${formatNumberTR(bus.avg_primary_metric, 1)} sa`}
                      </div>
                    </div>

                    <div className="surface-subtle p-2.5">
                      <div className="text-[10px] text-[var(--text-muted)]">Toplam İkmal</div>
                      <div className="font-mono font-bold text-[var(--text-primary)] mt-0.5">
                        {formatNumberTR(bus.total_fuel_volume, 0)} {bus.fuel_unit}
                      </div>
                    </div>

                    <div className="surface-subtle p-2.5">
                      <div className="text-[10px] text-[var(--text-muted)]">Risk Skoru</div>
                      <div className="font-mono font-bold text-[var(--text-primary)] mt-0.5">
                        %{formatNumberTR(bus.consensus_score_pct, 0)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="w-full h-1.5 rounded-full bg-[var(--bg-muted)] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(8, bus.consensus_score_pct || 8)}%`,
                          backgroundColor: st.barColor,
                        }}
                      />
                    </div>
                    {bus.inspection_status !== 'NORMAL' &&
                      getBusPlainTagsTR(bus.distinct_algorithms, 2).length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {getBusPlainTagsTR(bus.distinct_algorithms, 2).map((tag) => (
                            <span
                              key={tag}
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                                st.isRisky
                                  ? 'badge-critical'
                                  : 'surface-subtle text-[var(--bus-safe-fg)] border border-[var(--bus-safe-border)]'
                              }`}
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                      {buildBusPlainReasonLineTR(bus)}
                    </p>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                    {bus.latest_odometer_km
                      ? `KM: ${Math.round(bus.latest_odometer_km).toLocaleString('tr-TR')}`
                      : `${bus.tx_count} ikmal fişi`}
                  </span>
                  <button
                    type="button"
                    data-testid={`fleet-inspect-btn-${bus.vehicle_id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedVehicleId(bus.vehicle_id);
                      setDossierTab('overview');
                    }}
                    className="btn-primary text-xs py-1.5 px-3 shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>İncele</span>
                  </button>
                </div>
              </div>
            );
          })}
          {filteredItems.length === 0 && (
            <div className="col-span-full surface-card p-10 text-center text-xs text-[var(--text-muted)]">
              Seçili kriterlere uyan otobüs bulunamadı.
            </div>
          )}
          {filteredItems.length > visibleCardCount && (
            <div className="col-span-full flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCardCount((c) => c + 60)}
                className="btn-secondary"
              >
                Daha Fazla Göster ({visibleCardCount} / {filteredItems.length})
              </button>
            </div>
          )}
        </div>
      )}

      {/* Detaylı Analiz Kartı Çekmecesi ("İncele") */}
      {selectedVehicleId !== null && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex justify-end animate-backdrop-in"
          onClick={() => setSelectedVehicleId(null)}
        >
          <div
            data-testid="fleet-dossier-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Araç Detaylı Analiz Kartı"
            className="w-full max-w-4xl bg-[var(--bg-surface)] border-l border-[var(--border-default)] h-full overflow-y-auto p-6 space-y-5 animate-drawer-right"
            onClick={(e) => e.stopPropagation()}
          >
            {dossierQuery.isLoading && (
              <div className="p-12 text-center text-sm text-[var(--text-muted)]">
                Otobüsün detaylı analiz verileri hazırlanıyor...
              </div>
            )}

            {activeBus && dossier && (
              <>
                {/* Çekmece Üst Başlığı */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-default)] pb-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-2xl font-extrabold text-[var(--text-primary)]">
                        {activeBus.plate_number}
                      </span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          activeBus.fuel_type === 'CNG' ? 'badge-cng' : 'badge-diesel'
                        }`}
                      >
                        {activeBus.fuel_type === 'CNG' ? 'CNG' : 'Motorin'}
                      </span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          statusMetaTR(activeBus.inspection_status).badgeClass
                        }`}
                      >
                        {statusMetaTR(activeBus.inspection_status).label}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                      {activeBus.brand} · {activeBus.model}
                      {activeBus.manufacture_year
                        ? ` · ${activeBus.manufacture_year} Model (${activeBus.vehicle_age} Yaş)`
                        : ''}{' '}
                      · Garaj:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {activeBus.current_garage}
                      </strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="print-dossier-btn"
                      onClick={() => printVehicleInspectionSheet(dossier, activeRangeLabelTR)}
                      className="btn-secondary"
                    >
                      <Printer className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                      <span>Denetim Fişi Yazdır</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedVehicleId(null)}
                      aria-label="Kapat"
                      className="btn-secondary p-2"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Hızlı Araç Metrik Kartları */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="surface-subtle p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Toplam Yakıt</div>
                    <div className="text-lg font-extrabold text-[var(--text-primary)] font-mono mt-0.5">
                      {formatNumberTR(activeBus.total_fuel_volume, 1)} {activeBus.fuel_unit}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {activeBus.tx_count} ikmal fişi
                    </div>
                  </div>
                  <div className="surface-subtle p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {activeBus.fuel_type === 'CNG' ? '100 km Tüketim' : 'Ort. Dolum Aralığı'}
                    </div>
                    <div className="text-lg font-extrabold text-[var(--accent-ink)] font-mono mt-0.5">
                      {activeBus.fuel_type === 'CNG' &&
                      activeBus.fuel_per_100km_operational !== null
                        ? `${formatNumberTR(activeBus.fuel_per_100km_operational, 1)} m³`
                        : `${formatNumberTR(activeBus.avg_primary_metric, 1)} sa`}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {activeBus.latest_odometer_km
                        ? `Son KM: ${Math.round(activeBus.latest_odometer_km).toLocaleString('tr-TR')}`
                        : `İstasyon: ${activeBus.stations_visited}`}
                    </div>
                  </div>
                  <div className="surface-subtle p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Veri Kalitesi</div>
                    <div className="text-lg font-extrabold text-[var(--text-primary)] font-mono mt-0.5">
                      %{formatNumberTR(activeBus.data_quality_score, 1)}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Doğrulanmış satır oranı
                    </div>
                  </div>
                  <div className="surface-subtle p-3.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Risk Skoru</div>
                    <div className="text-lg font-extrabold text-[var(--status-critical-fg)] font-mono mt-0.5">
                      %{formatNumberTR(activeBus.consensus_score_pct, 0)}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Fazla: +{formatNumberTR(activeBus.excess_fuel, 1)} {activeBus.fuel_unit}
                    </div>
                  </div>
                </div>

                {/* Detay Kartı Sekmeleri */}
                <div className="inline-flex p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)]">
                  <button
                    type="button"
                    onClick={() => setDossierTab('overview')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition ${
                      dossierTab === 'overview'
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Grafik ve Bulgular
                  </button>
                  <button
                    type="button"
                    onClick={() => setDossierTab('refuels')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition ${
                      dossierTab === 'refuels'
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Son İkmaller ({dossier.recent_refuels.length})
                  </button>
                  {(dossier.routes.length > 0 || dossier.drivers.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setDossierTab('operations')}
                      className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition ${
                        dossierTab === 'operations'
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Hatlar ve Şoförler ({dossier.routes.length})
                    </button>
                  )}
                </div>

                {dossierTab === 'overview' && (
                  <div className="space-y-5">
                    {/* Herkesin Tek Bakışta Anlayacağı Sade Durum ve Gerekçe Özeti */}
                    <div
                      data-testid="dossier-plain-verdict"
                      className={`rounded-xl p-4 space-y-2.5 ${
                        activeBus.inspection_status === 'INSPECTION_RECOMMENDED'
                          ? 'border border-[var(--status-critical-border)] bg-[var(--bus-risky-bg)]'
                          : activeBus.inspection_status === 'WATCHLIST'
                            ? 'border border-[var(--bus-safe-border)] bg-[var(--bus-safe-bg)]'
                            : 'surface-subtle border border-[var(--border-default)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {activeBus.inspection_status === 'INSPECTION_RECOMMENDED' ? (
                            <ShieldAlert className="w-4 h-4 text-[var(--status-critical-fg)] shrink-0" />
                          ) : activeBus.inspection_status === 'WATCHLIST' ? (
                            <Info className="w-4 h-4 text-[var(--bus-safe-fg)] shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
                          )}
                          <h4 className="text-sm font-bold text-[var(--text-primary)]">
                            {activeBus.inspection_status === 'INSPECTION_RECOMMENDED'
                              ? 'Neden İnceleme Öneriliyor?'
                              : activeBus.inspection_status === 'WATCHLIST'
                                ? 'Neden Önleyici İzlemede?'
                                : 'Durum Özeti: Normal Seyir'}
                          </h4>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                            statusMetaTR(activeBus.inspection_status).badgeClass
                          }`}
                        >
                          {statusMetaTR(activeBus.inspection_status).label}
                        </span>
                      </div>

                      {activeBus.inspection_status === 'WATCHLIST' && (
                        <p className="text-xs font-medium text-[var(--bus-safe-fg)] leading-relaxed">
                          Acil servis gerektirmiyor; tekil veya eski bir sapma nedeniyle gelecek
                          dolumları takip ediliyor.
                        </p>
                      )}

                      {getBusPlainTagsTR(activeBus.distinct_algorithms, 3).length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {getBusPlainTagsTR(activeBus.distinct_algorithms, 3).map((tag) => (
                            <span
                              key={tag}
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                                activeBus.inspection_status === 'INSPECTION_RECOMMENDED'
                                  ? 'badge-critical'
                                  : 'badge-bus-safe'
                              }`}
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}

                      {dossier.inspection_reasons_tr.length > 0 ? (
                        <ul className="space-y-1.5">
                          {dossier.inspection_reasons_tr.map((r, idx) => (
                            <li
                              key={idx}
                              className="text-xs text-[var(--text-primary)] flex items-start gap-2 leading-relaxed"
                            >
                              <span
                                className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${
                                  activeBus.inspection_status === 'INSPECTION_RECOMMENDED'
                                    ? 'bg-[var(--status-critical)]'
                                    : 'bg-[var(--bus-safe-accent)]'
                                }`}
                              />
                              <span>{humanizeInspectionReasonTR(r)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                          {buildBusPlainReasonLineTR(activeBus)}
                        </p>
                      )}

                      <div className="pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] flex items-start gap-2 leading-relaxed">
                        <CheckCircle2 className="w-4 h-4 text-[var(--accent-ink)] shrink-0 mt-0.5" />
                        <div>
                          <strong className="text-[var(--text-primary)]">
                            Önerilen İlk Adım:{' '}
                          </strong>
                          {activeBus.recommended_action_tr}
                        </div>
                      </div>
                    </div>

                    {/* Araç Zaman Serisi Kontrol Grafiği */}
                    {activeBus.fuel_type === 'CNG' &&
                    cngSeriesQuery.data &&
                    cngSeriesQuery.data.points.length > 0 ? (
                      <div className="surface-card p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                              Yakıt Tüketim Grafiği
                            </h4>
                            <p className="text-[11px] text-[var(--text-muted)]">
                              CNG İstatistiksel Süreç Kontrolü (SPC / CUSUM)
                            </p>
                          </div>
                          <div className="inline-flex p-0.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)]">
                            <button
                              type="button"
                              onClick={() => setCngChartMode('consumption')}
                              className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                                cngChartMode === 'consumption'
                                  ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                                  : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              Tüketim (m³/100km)
                            </button>
                            <button
                              type="button"
                              onClick={() => setCngChartMode('cusum')}
                              className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                                cngChartMode === 'cusum'
                                  ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                                  : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              CUSUM Kayma
                            </button>
                          </div>
                        </div>
                        <AnnotatedCngChart
                          points={cngSeriesQuery.data.points}
                          baselineMean={cngSeriesQuery.data.baseline_mean}
                          spcUcl={cngSeriesQuery.data.spc_ucl}
                          cusumUcl={cngSeriesQuery.data.cusum_ucl}
                          mode={cngChartMode}
                        />
                      </div>
                    ) : activeBus.fuel_type === 'DIESEL' &&
                      dieselSeriesQuery.data &&
                      dieselSeriesQuery.data.points.length > 0 ? (
                      <div className="surface-card p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                              Dolum Hacmi ve Aralığı Grafiği
                            </h4>
                            <p className="text-[11px] text-[var(--text-muted)]">
                              Motorin Dolum Hacmi ve Süre Kontrolü
                            </p>
                          </div>
                          <div className="inline-flex p-0.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-default)]">
                            <button
                              type="button"
                              onClick={() => setDieselChartMode('volume')}
                              className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                                dieselChartMode === 'volume'
                                  ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                                  : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              Hacim (L)
                            </button>
                            <button
                              type="button"
                              onClick={() => setDieselChartMode('interval')}
                              className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                                dieselChartMode === 'interval'
                                  ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                                  : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              Dolum Aralığı (sa)
                            </button>
                          </div>
                        </div>
                        <AnnotatedDieselChart
                          points={dieselSeriesQuery.data.points}
                          medianLiters={dieselSeriesQuery.data.median_liters}
                          minSafeIntervalHours={dieselSeriesQuery.data.min_safe_interval_hours}
                          mode={dieselChartMode}
                        />
                      </div>
                    ) : dossier.monthly_fuel.length > 0 ? (
                      <div className="surface-card p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                            Aylık Yakıt Tüketim Dağılımı ({activeBus.fuel_unit})
                          </h4>
                          <span className="text-xs text-[var(--text-muted)] font-mono">
                            İstasyonlar: {activeBus.stations_visited || 'Merkez'}
                          </span>
                        </div>
                        <div className="h-[200px] w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={dossier.monthly_fuel}>
                              <CartesianGrid strokeDasharray="3 3" stroke={chartPalette.grid} />
                              <XAxis
                                dataKey="month_label"
                                stroke={chartPalette.axis}
                                fontSize={11}
                              />
                              <YAxis stroke={chartPalette.axis} fontSize={11} />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: chartPalette.tooltipBg,
                                  borderColor: chartPalette.tooltipBorder,
                                  color: chartPalette.tooltipText,
                                  borderRadius: '10px',
                                  fontSize: '12px',
                                }}
                              />
                              <Bar
                                dataKey="volume"
                                name={`Yakıt (${activeBus.fuel_unit})`}
                                fill={
                                  activeBus.fuel_type === 'CNG'
                                    ? 'var(--series-cng)'
                                    : 'var(--series-diesel)'
                                }
                                radius={[6, 6, 0, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    ) : null}

                    {/* 5 Bağımsız Algoritma Karnesi (Analist Detayı — Varsayılan Kapalı) */}
                    <div className="surface-card p-4 space-y-3">
                      <button
                        type="button"
                        data-testid="dossier-tech-details-toggle"
                        aria-expanded={techDetailsOpen}
                        onClick={() => setTechDetailsOpen((v) => !v)}
                        className="w-full flex flex-wrap items-center justify-between gap-2 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                            Çoklu Algoritma Analiz Özeti
                          </h4>
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full surface-subtle text-[var(--text-secondary)] border border-[var(--border-default)]">
                            {activeBus.distinct_algorithms.length}/{activeDetectors.length} kontrol
                            uyardı · Analist Detayı
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-ink)]">
                          <span>{techDetailsOpen ? 'Gizle' : 'Detayları Aç'}</span>
                          {techDetailsOpen ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {techDetailsOpen && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                          {activeDetectors.map((det) => {
                            const hit = activeBus.distinct_algorithms.includes(det.key);
                            return (
                              <div
                                key={det.key}
                                className={`rounded-lg p-3 border text-xs ${
                                  hit ? 'badge-critical' : 'surface-subtle'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-[var(--text-primary)]">
                                    {det.shortTitle}
                                  </span>
                                  {hit ? (
                                    <ShieldAlert className="w-4 h-4 text-[var(--status-critical)] shrink-0" />
                                  ) : (
                                    <CheckCircle2 className="w-4 h-4 text-[var(--status-normal)] shrink-0" />
                                  )}
                                </div>
                                <p className="text-[11px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                                  {det.subtitle}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {Object.keys(dossier.extra_attributes).length > 0 && (
                      <div className="surface-card p-4 space-y-3">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                          Ek Dosya Bilgileri
                        </h4>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {Object.entries(dossier.extra_attributes)
                            .slice(0, 9)
                            .map(([k, v]) => (
                              <div key={k} className="surface-subtle px-3 py-2 text-xs">
                                <div className="text-[10px] text-[var(--text-muted)] truncate">
                                  {k}
                                </div>
                                <div className="font-mono text-[var(--text-primary)] font-semibold truncate">
                                  {String(v)}
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {dossierTab === 'refuels' && (
                  <div className="surface-card p-4 space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      Son İkmal Hareketleri
                    </h4>
                    {dossier.recent_refuels.length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">İkmal kaydı bulunamadı.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)]">
                            <tr>
                              <th className="py-2 pr-3">Tarih / Zaman</th>
                              <th className="py-2 pr-3">İstasyon / Garaj</th>
                              <th className="py-2 pr-3">Miktar</th>
                              <th className="py-2 pr-3">Sayaç KM</th>
                              <th className="py-2 pr-3">Hesaplanan Ölçüt</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)]">
                            {dossier.recent_refuels.map((tx) => (
                              <tr key={tx.tx_id} className="text-[var(--text-primary)]">
                                <td className="py-2 pr-3 font-mono">{tx.timestamp_label}</td>
                                <td className="py-2 pr-3">{tx.location_name}</td>
                                <td className="py-2 pr-3 font-mono font-bold">
                                  {formatNumberTR(tx.volume, 1)} {tx.unit}
                                </td>
                                <td className="py-2 pr-3 font-mono text-[var(--text-muted)]">
                                  {tx.odometer_km
                                    ? `${Math.round(tx.odometer_km).toLocaleString('tr-TR')} km`
                                    : '—'}
                                </td>
                                <td className="py-2 pr-3 font-mono text-[var(--accent-ink)]">
                                  {tx.metric_label}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {dossierTab === 'operations' && (
                  <div className="space-y-4">
                    <div className="surface-card p-4 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
                        <Route className="w-4 h-4 text-[var(--series-cng)]" /> Görev Yaptığı Hatlar
                      </h4>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)]">
                            <tr>
                              <th className="py-2 pr-3">Hat ID</th>
                              <th className="py-2 pr-3">Uzunluk</th>
                              <th className="py-2 pr-3">12 Gün Sefer</th>
                              <th className="py-2 pr-3">9 Ay Tahmini Yolcu</th>
                              <th className="py-2 pr-3">9 Ay Tahmini KM</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)]">
                            {dossier.routes.map((rt, i) => (
                              <tr
                                key={`${rt.route_id}-${i}`}
                                className="text-[var(--text-primary)]"
                              >
                                <td className="py-2 pr-3 font-mono font-bold text-[var(--series-cng)]">
                                  {rt.route_id}
                                </td>
                                <td className="py-2 pr-3 font-mono">
                                  {rt.route_length_km
                                    ? `${formatNumberTR(rt.route_length_km, 1)} km`
                                    : '—'}
                                </td>
                                <td className="py-2 pr-3 font-mono">{rt.trips_12d}</td>
                                <td className="py-2 pr-3 font-mono font-semibold">
                                  {rt.est_passengers_9m.toLocaleString('tr-TR')}
                                </td>
                                <td className="py-2 pr-3 font-mono">
                                  {formatNumberTR(rt.est_km_9m, 0)} km
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="surface-card p-4 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
                        <Users className="w-4 h-4 text-[var(--accent-ink)]" /> Şoför Dağılımı
                      </h4>
                      <div className="overflow-x-auto max-h-64">
                        <table className="w-full text-left text-xs">
                          <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)]">
                            <tr>
                              <th className="py-2 pr-3">Şoför Kodu</th>
                              <th className="py-2 pr-3">Sefer</th>
                              <th className="py-2 pr-3">Yolcu</th>
                              <th className="py-2 pr-3">Sefer KM</th>
                              <th className="py-2 pr-3">Aktif Gün</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)]">
                            {dossier.drivers.map((dr, i) => (
                              <tr
                                key={`${dr.driver_code}-${i}`}
                                className="text-[var(--text-primary)]"
                              >
                                <td className="py-2 pr-3 font-mono font-bold text-[var(--accent-ink)]">
                                  {dr.driver_code}
                                </td>
                                <td className="py-2 pr-3 font-mono">{dr.trips_12d}</td>
                                <td className="py-2 pr-3 font-mono">
                                  {dr.passengers_12d.toLocaleString('tr-TR')}
                                </td>
                                <td className="py-2 pr-3 font-mono">
                                  {formatNumberTR(dr.trip_km_12d, 1)} km
                                </td>
                                <td className="py-2 pr-3 font-mono">{dr.active_days} gün</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
