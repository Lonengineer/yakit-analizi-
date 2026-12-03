import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bus,
  CheckCircle2,
  CloudSun,
  Eye,
  Flame,
  Gauge,
  Info,
  LayoutGrid,
  LayoutList,
  MapPin,
  Printer,
  Route,
  Search,
  ShieldAlert,
  Sparkles,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { FleetCommandVehicle, FuelType } from '../api/types';
import { MicroMetricBar } from '../components/ChartTooltips';
import { DossierSkeleton } from '../components/MotionPrimitives';
import { VirtualDataTable } from '../components/VirtualDataTable';
import { printVehicleInspectionSheet } from '../lib/exportUtils';
import {
  buildEnvironmentalContextTR,
  CNG_DETECTORS,
  DIESEL_DETECTORS,
  formatNumberTR,
  humanizeInspectionReasonTR,
} from '../lib/formatters';
import { useTheme } from '../lib/ThemeContext';
import { useTimeFilter } from '../lib/TimeFilterContext';

interface FleetCommandViewProps {
  onOpenAnomalyForFuel: (fuel: FuelType, vehicleId?: number) => void;
  onOpenDataCenter: () => void;
  initialDossierVehicleId?: number | null;
  focusKey?: number;
}

type StatusFilter = 'ALL' | 'INSPECTION_RECOMMENDED' | 'WATCHLIST' | 'NORMAL';
type SortKey = 'RISK' | 'VOLUME' | 'EFFICIENCY' | 'PASSENGERS' | 'PLATE';

export function FleetCommandView({
  onOpenAnomalyForFuel,
  onOpenDataCenter,
  initialDossierVehicleId = null,
  focusKey = 0,
}: FleetCommandViewProps): React.ReactElement {
  const { chartPalette } = useTheme();
  const [search, setSearch] = useState('');
  const [fuelFilter, setFuelFilter] = useState<'ALL' | FuelType>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [garageFilter, setGarageFilter] = useState<string>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('RISK');
  const [layoutMode, setLayoutMode] = useState<'table' | 'grid'>('table');
  const [selectedVehicleId, setSelectedVehicleId] = useState<number | null>(
    initialDossierVehicleId
  );
  const [dossierTab, setDossierTab] = useState<'overview' | 'operations' | 'refuels'>('overview');

  useEffect(() => {
    if (initialDossierVehicleId !== null) {
      setSelectedVehicleId(initialDossierVehicleId);
      setDossierTab('overview');
    }
  }, [initialDossierVehicleId, focusKey]);

  const { timeWindow, activeRangeLabelTR } = useTimeFilter();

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

  useEffect(() => {
    if (selectedVehicleId === null) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setSelectedVehicleId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedVehicleId]);

  const cmd = commandQuery.data;
  const allItems = useMemo(() => cmd?.items ?? [], [cmd]);

  const fleetMaxMetrics = useMemo(() => {
    let maxCngVol = 1;
    let maxDieselVol = 1;
    let maxCngEff = 1;
    let maxDieselEff = 1;
    let maxPass = 1;
    for (const it of allItems) {
      if (it.fuel_type === 'CNG') {
        if (it.total_fuel_volume > maxCngVol) maxCngVol = it.total_fuel_volume;
        if ((it.fuel_per_100km_operational ?? 0) > maxCngEff) {
          maxCngEff = it.fuel_per_100km_operational ?? 1;
        }
      } else {
        if (it.total_fuel_volume > maxDieselVol) maxDieselVol = it.total_fuel_volume;
        if ((it.fuel_per_100km_operational ?? 0) > maxDieselEff) {
          maxDieselEff = it.fuel_per_100km_operational ?? 1;
        }
      }
      if (it.est_passengers_9m > maxPass) maxPass = it.est_passengers_9m;
    }
    return { maxCngVol, maxDieselVol, maxCngEff, maxDieselEff, maxPass };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toUpperCase();
    const list = allItems.filter((item) => {
      if (fuelFilter !== 'ALL' && item.fuel_type !== fuelFilter) return false;
      if (statusFilter !== 'ALL' && item.inspection_status !== statusFilter) return false;
      if (garageFilter !== 'ALL' && item.current_garage !== garageFilter) return false;
      if (q) {
        const hay =
          `${item.plate_number} ${item.brand} ${item.model} ${item.current_garage} ${item.stations_visited} ${item.route_codes_csv}`.toUpperCase();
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
      if (sortKey === 'PASSENGERS') return b.est_passengers_9m - a.est_passengers_9m;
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
        header: 'Plaka & Araç Kimliği',
        cell: (info) => {
          const r = info.row.original;
          return (
            <div className="flex items-center gap-2.5">
              <div
                className={`w-1.5 h-8 rounded-full shrink-0 ${
                  r.inspection_status === 'INSPECTION_RECOMMENDED'
                    ? 'bg-rose-500'
                    : r.inspection_status === 'WATCHLIST'
                      ? 'bg-amber-400'
                      : 'bg-emerald-500/70'
                }`}
              />
              <div>
                <div className="font-mono font-extrabold text-white text-xs tracking-wide">
                  {r.plate_number}
                </div>
                <div className="text-[11px] text-slate-400">
                  {r.brand} · {r.model}
                  {r.manufacture_year ? ` (${r.manufacture_year})` : ''}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'fuel_type',
        header: 'Yakıt & Garaj',
        cell: (info) => {
          const r = info.row.original;
          const isCng = r.fuel_type === 'CNG';
          return (
            <div className="space-y-0.5">
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                  isCng
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                {isCng ? <Gauge className="w-3 h-3" /> : <Flame className="w-3 h-3" />}
                {isCng ? 'CNG' : 'Motorin'}
              </span>
              <div className="text-[11px] text-slate-400 truncate max-w-[140px]">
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
              <div className="font-mono font-bold text-white text-xs">
                {formatNumberTR(r.total_fuel_volume, 1)} {r.fuel_unit}
              </div>
              <div className="text-[11px] text-slate-400">{r.tx_count} dolum kaydı</div>
              <MicroMetricBar
                value={r.total_fuel_volume}
                max={isCng ? fleetMaxMetrics.maxCngVol : fleetMaxMetrics.maxDieselVol}
                tone={isCng ? 'cyan' : 'amber'}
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
                  <div className="font-mono font-semibold text-slate-100 text-xs">
                    {formatNumberTR(r.fuel_per_100km_operational, 1)} m³/100km
                  </div>
                  <MicroMetricBar
                    value={r.fuel_per_100km_operational}
                    max={fleetMaxMetrics.maxCngEff}
                    tone={r.inspection_status === 'INSPECTION_RECOMMENDED' ? 'rose' : 'emerald'}
                  />
                </>
              ) : (
                <div className="font-mono text-slate-300 text-xs">
                  Ort. Δt: {formatNumberTR(r.avg_primary_metric, 1)} sa
                </div>
              )}
              <div className="text-[11px] text-slate-400 font-mono mt-0.5">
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
        header: 'Sağlık & Risk Durumu',
        cell: (info) => {
          const r = info.row.original;
          const isRec = r.inspection_status === 'INSPECTION_RECOMMENDED';
          const isWatch = r.inspection_status === 'WATCHLIST';
          return (
            <div className="space-y-1 min-w-[145px]">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    isRec
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                      : isWatch
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {isRec ? 'İnceleme Önerisi' : isWatch ? 'Önleyici İzleme' : 'Normal Seyir'}
                </span>
                {r.consensus_score_pct > 0 && (
                  <span className="font-mono text-[11px] font-bold text-slate-300">
                    %{formatNumberTR(r.consensus_score_pct, 0)}
                  </span>
                )}
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    isRec ? 'bg-rose-500' : isWatch ? 'bg-amber-400' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.max(8, r.consensus_score_pct || 8)}%` }}
                />
              </div>
            </div>
          );
        },
      },
      {
        id: 'inspect_action',
        header: '360° Araç İnceleme',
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
              className="btn-glass-inspect"
            >
              <Eye className="w-3.5 h-3.5 text-emerald-400" />
              <span>Detaylı İncele</span>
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
    <div className="space-y-6">
      {/* Üst Komuta Başlığı */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 tracking-wide uppercase">
            <Sparkles className="w-3.5 h-3.5" /> Birleşik Filo Komuta Merkezi
          </span>
          <h2 className="text-2xl font-bold text-white tracking-tight mt-1">
            Tüm Otobüsler & 360° Dijital Araç Karneleri
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Her otobüsün yakıt tüketimi, sayaç/sefer geçmişi ve 5 algoritmalı sağlık karnesini tek
            tıkla detaylı inceleyin
          </p>
        </div>

        <button type="button" onClick={onOpenDataCenter} className="btn-glass-inspect">
          <span>Yeni Excel / Sefer Verisi Senkronize Et</span>
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>

      {/* 4 Liquid Glass Özet KPI Kartı */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="card-interactive rounded-[22px] bg-slate-900/90 border border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Kayıtlı Toplam Otobüs</span>
            <Bus className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-3xl font-extrabold text-white mt-2 tabular-nums">
            {(cmd?.total_vehicles ?? 0).toLocaleString('tr-TR')}
          </div>
          <div className="mt-3 space-y-1.5">
            <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden flex">
              <div
                className="bg-cyan-500 h-full"
                style={{
                  width: `${
                    cmd && cmd.total_vehicles > 0
                      ? (cmd.cng_vehicles / cmd.total_vehicles) * 100
                      : 50
                  }%`,
                }}
              />
              <div className="bg-amber-500 h-full flex-1" />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="text-cyan-300 font-semibold">{cmd?.cng_vehicles ?? 0} CNG</span>
              <span className="text-amber-300 font-semibold">
                {cmd?.diesel_vehicles ?? 0} Motorin
              </span>
            </div>
          </div>
        </div>

        <div className="card-interactive rounded-[22px] bg-slate-900/90 border border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Filo Sağlık Sınıflandırması</span>
            <Activity className="w-4 h-4 text-rose-400" />
          </div>
          <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
            <button
              type="button"
              onClick={() =>
                setStatusFilter((s) =>
                  s === 'INSPECTION_RECOMMENDED' ? 'ALL' : 'INSPECTION_RECOMMENDED'
                )
              }
              className="rounded-[14px] bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 py-2 px-1 transition"
            >
              <div className="text-lg font-extrabold text-rose-300 tabular-nums">
                {cmd?.inspection_recommended_count ?? 0}
              </div>
              <div className="text-[10px] text-rose-200/80 font-medium">İnceleme</div>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter((s) => (s === 'WATCHLIST' ? 'ALL' : 'WATCHLIST'))}
              className="rounded-[14px] bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 py-2 px-1 transition"
            >
              <div className="text-lg font-extrabold text-amber-300 tabular-nums">
                {cmd?.watchlist_count ?? 0}
              </div>
              <div className="text-[10px] text-amber-200/80 font-medium">İzlemede</div>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter((s) => (s === 'NORMAL' ? 'ALL' : 'NORMAL'))}
              className="rounded-[14px] bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 py-2 px-1 transition"
            >
              <div className="text-lg font-extrabold text-emerald-300 tabular-nums">
                {cmd?.normal_count ?? 0}
              </div>
              <div className="text-[10px] text-emerald-200/80 font-medium">Normal</div>
            </button>
          </div>
        </div>

        <div className="card-interactive rounded-[22px] bg-slate-900/90 border border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Kümülatif İkmal Hacmi</span>
            <Flame className="w-4 h-4 text-amber-400" />
          </div>
          <div className="mt-2 space-y-1">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-slate-400">CNG Doğalgaz:</span>
              <span className="font-mono text-base font-extrabold text-cyan-300">
                {formatNumberTR(cmd?.total_cng_volume_m3 ?? 0, 0)} m³
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-slate-400">Motorin (Dizel):</span>
              <span className="font-mono text-base font-extrabold text-amber-300">
                {formatNumberTR(cmd?.total_diesel_volume_liters ?? 0, 0)} L
              </span>
            </div>
          </div>
          <div className="mt-2.5 pt-2 border-t border-slate-800/70 text-[11px] text-slate-400">
            {cmd?.garages.length ?? 0} aktif garaj / bölge merkezi
          </div>
        </div>

        <div className="card-interactive rounded-[22px] bg-slate-900/90 border border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Operasyonel Sefer & Yolcu</span>
            <Users className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="text-2xl font-extrabold text-white mt-2 tabular-nums">
            {(cmd?.total_est_passengers_9m ?? 0) > 0
              ? `${((cmd?.total_est_passengers_9m ?? 0) / 1_000_000).toLocaleString('tr-TR', {
                  maximumFractionDigits: 2,
                })} Milyon`
              : 'Sefer Bekleniyor'}
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-800/70 flex items-center justify-between text-[11px] text-slate-400">
            <span>9 Aylık Yolcu Hacmi</span>
            <span className="font-mono text-slate-300">
              {formatNumberTR(cmd?.total_est_km_9m ?? 0, 0)} km
            </span>
          </div>
        </div>
      </div>

      {/* Filtre, Arama, Sıralama ve Görünüm Çubuğu */}
      <div className="rounded-[22px] border border-slate-800 bg-slate-900/80 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Plaka, marka, garaj, istasyon veya HAT_001 ara..."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="inline-flex p-1 rounded-xl bg-slate-950 border border-slate-800">
            {(['ALL', 'CNG', 'DIESEL'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFuelFilter(f)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  fuelFilter === f
                    ? 'bg-emerald-500 text-slate-950 font-bold shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {f === 'ALL' ? 'Tüm Yakıtlar' : f === 'CNG' ? 'CNG' : 'Motorin'}
              </button>
            ))}
          </div>

          <select
            aria-label="Durum Filtresi"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
          >
            <option value="ALL">Tüm Sağlık Durumları</option>
            <option value="INSPECTION_RECOMMENDED">⚠️ İnceleme Önerilenler</option>
            <option value="WATCHLIST">Önleyici İzlemedekiler</option>
            <option value="NORMAL">✓ Normal Seyirdekiler</option>
          </select>

          {(cmd?.garages.length ?? 0) > 1 && (
            <select
              aria-label="Garaj Filtresi"
              value={garageFilter}
              onChange={(e) => setGarageFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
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
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-400"
          >
            <option value="RISK">Sırala: Risk & Anomali Öncelikli</option>
            <option value="VOLUME">Sırala: Toplam Yakıt (Yüksek → Düşük)</option>
            <option value="EFFICIENCY">Sırala: 100km Birim Tüketim</option>
            <option value="PASSENGERS">Sırala: Taşınan Yolcu Sayısı</option>
            <option value="PLATE">Sırala: Plaka (A → Z)</option>
          </select>

          <div className="inline-flex p-1 rounded-xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => setLayoutMode('table')}
              title="Liste / Tablo Görünümü"
              className={`p-1.5 rounded-lg transition ${
                layoutMode === 'table'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutList className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('grid')}
              title="Modern Kart Izgarası"
              className={`p-1.5 rounded-lg transition ${
                layoutMode === 'grid'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Ana Filo Görünümü */}
      {allItems.length === 0 && !commandQuery.isLoading ? (
        <div className="rounded-[22px] border border-slate-800 bg-slate-900/60 p-12 text-center space-y-4">
          <Bus className="w-10 h-10 text-slate-500 mx-auto" />
          <div className="space-y-1">
            <h3 className="text-base font-bold text-white">Henüz Filo Verisi Yüklenmedi</h3>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Yüklediğiniz Excel çalışma kitaplarını veya örnek filoyu içeri aktardığınızda tüm
              otobüsler burada listelenir.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenDataCenter}
            className="px-5 py-2.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition"
          >
            Filo & Veri Aktarım Merkezine Git →
          </button>
        </div>
      ) : layoutMode === 'table' ? (
        <VirtualDataTable
          data={filteredItems}
          columns={columns}
          heightPx={540}
          rowHeightPx={56}
          exportFileName="filo_otobus_listesi.csv"
          onRowClick={(row) => {
            setSelectedVehicleId(row.vehicle_id);
            setDossierTab('overview');
          }}
          selectedRowPredicate={(row) => row.vehicle_id === selectedVehicleId}
          emptyMessage="Arama veya filtre kriterlerinize uyan otobüs bulunamadı."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredItems.map((bus) => {
            const isRec = bus.inspection_status === 'INSPECTION_RECOMMENDED';
            const isWatch = bus.inspection_status === 'WATCHLIST';
            const isCng = bus.fuel_type === 'CNG';
            return (
              <div
                key={bus.vehicle_id}
                onClick={() => {
                  setSelectedVehicleId(bus.vehicle_id);
                  setDossierTab('overview');
                }}
                className={`card-interactive cursor-pointer group rounded-[22px] border p-5 flex flex-col justify-between gap-4 ${
                  isRec
                    ? 'border-rose-500/35 bg-slate-900/90'
                    : isWatch
                      ? 'border-amber-500/30 bg-slate-900/90'
                      : 'border-slate-800 bg-slate-900/80'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-base font-extrabold text-white">
                        {bus.plate_number}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {bus.brand} · {bus.model}
                        {bus.manufacture_year ? ` · ${bus.manufacture_year}` : ''}
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                        isRec
                          ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                          : isWatch
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      }`}
                    >
                      {isRec ? '⚠️ İnceleme' : isWatch ? 'İzlemede' : '✓ Normal'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 rounded-[14px] bg-slate-950/70 border border-slate-800/80 p-3 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-500 block">Toplam Yakıt</span>
                      <span
                        className={`font-mono font-bold ${
                          isCng ? 'text-cyan-300' : 'text-amber-300'
                        }`}
                      >
                        {formatNumberTR(bus.total_fuel_volume, 0)} {bus.fuel_unit}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Verimlilik / Sayaç</span>
                      <span className="font-mono font-semibold text-slate-200">
                        {isCng && bus.fuel_per_100km_operational !== null
                          ? `${formatNumberTR(bus.fuel_per_100km_operational, 1)} m³/100km`
                          : bus.latest_odometer_km
                            ? `${Math.round(bus.latest_odometer_km).toLocaleString('tr-TR')} km`
                            : `${bus.tx_count} dolum`}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 text-slate-500" /> {bus.current_garage}
                    </span>
                    {bus.est_passengers_9m > 0 && (
                      <span className="font-mono text-slate-300">
                        {bus.est_passengers_9m.toLocaleString('tr-TR')} yolcu
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    Kalite:{' '}
                    <strong className="text-emerald-400 font-mono">
                      %{bus.data_quality_score}
                    </strong>
                    {bus.anomaly_count > 0 && (
                      <>
                        {' '}
                        · <strong className="text-rose-300">{bus.anomaly_count} sinyal</strong>
                      </>
                    )}
                  </span>
                  <span className="btn-glass-inspect">
                    <Eye className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Detaylı İncele</span>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Sağdan Kayarak Açılan 360° Liquid Glass Dijital Otobüs Karnesi Çekmecesi */}
      {selectedVehicleId !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex justify-end animate-backdrop-in"
          onClick={() => setSelectedVehicleId(null)}
        >
          <div
            className="w-full max-w-3xl bg-[#090e1a] border-l border-slate-800 h-full overflow-y-auto p-6 space-y-6 shadow-2xl animate-drawer-right"
            onClick={(e) => e.stopPropagation()}
          >
            {dossierQuery.isLoading || !activeBus ? (
              <DossierSkeleton />
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-2xl font-extrabold text-white">
                        {activeBus.plate_number}
                      </span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                          activeBus.fuel_type === 'CNG'
                            ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {activeBus.fuel_type === 'CNG' ? 'CNG Doğalgaz' : 'Motorin'}
                      </span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                          activeBus.inspection_status === 'INSPECTION_RECOMMENDED'
                            ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                            : activeBus.inspection_status === 'WATCHLIST'
                              ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        }`}
                      >
                        {activeBus.inspection_status === 'INSPECTION_RECOMMENDED'
                          ? '⚠️ İnceleme Önerisi'
                          : activeBus.inspection_status === 'WATCHLIST'
                            ? 'Önleyici İzleme'
                            : '✓ Normal Seyir'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      {activeBus.brand} · {activeBus.model}
                      {activeBus.manufacture_year
                        ? ` · ${activeBus.manufacture_year} Model (${activeBus.vehicle_age} Yaş)`
                        : ''}{' '}
                      · Garaj:{' '}
                      <strong className="text-slate-200">{activeBus.current_garage}</strong>
                      {activeBus.passenger_capacity
                        ? ` · Kapasite: ${activeBus.passenger_capacity} Yolcu`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="print-dossier-btn"
                      onClick={() => printVehicleInspectionSheet(dossier, activeRangeLabelTR)}
                      className="btn-glass-inspect"
                    >
                      <Printer className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Denetim Fişi Yazdır</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const ft = activeBus.fuel_type;
                        const vid = activeBus.vehicle_id;
                        setSelectedVehicleId(null);
                        onOpenAnomalyForFuel(ft, vid);
                      }}
                      className="btn-glass-inspect"
                    >
                      <Eye className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Anomalileri Detaylı İncele</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedVehicleId(null)}
                      aria-label="Kapat"
                      className="p-2 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Hızlı Araç Metrik Kartları */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-[16px] bg-slate-900/90 border border-slate-800 p-3.5">
                    <div className="text-[11px] text-slate-400">Toplam Yakıt</div>
                    <div className="text-lg font-extrabold text-white font-mono mt-0.5">
                      {formatNumberTR(activeBus.total_fuel_volume, 1)} {activeBus.fuel_unit}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {activeBus.tx_count} ikmal fişi
                    </div>
                  </div>
                  <div className="rounded-[16px] bg-slate-900/90 border border-slate-800 p-3.5">
                    <div className="text-[11px] text-slate-400">
                      {activeBus.fuel_type === 'CNG' ? '100 km Tüketim' : 'Ort. Dolum Aralığı'}
                    </div>
                    <div className="text-lg font-extrabold text-emerald-300 font-mono mt-0.5">
                      {activeBus.fuel_type === 'CNG' &&
                      activeBus.fuel_per_100km_operational !== null
                        ? `${formatNumberTR(activeBus.fuel_per_100km_operational, 1)} m³`
                        : `${formatNumberTR(activeBus.avg_primary_metric, 1)} sa`}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {activeBus.latest_odometer_km
                        ? `Son KM: ${Math.round(activeBus.latest_odometer_km).toLocaleString('tr-TR')}`
                        : `İstasyon: ${activeBus.stations_visited}`}
                    </div>
                  </div>
                  <div className="rounded-[16px] bg-slate-900/90 border border-slate-800 p-3.5">
                    <div className="text-[11px] text-slate-400">9 Ay Tahmini Yolcu</div>
                    <div className="text-lg font-extrabold text-indigo-300 font-mono mt-0.5">
                      {activeBus.est_passengers_9m > 0
                        ? activeBus.est_passengers_9m.toLocaleString('tr-TR')
                        : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {activeBus.est_km_9m > 0
                        ? `${formatNumberTR(activeBus.est_km_9m, 0)} sefer km`
                        : 'Sefer özeti yok'}
                    </div>
                  </div>
                  <div className="rounded-[16px] bg-slate-900/90 border border-slate-800 p-3.5">
                    <div className="text-[11px] text-slate-400">Tutarsızlık Puanı</div>
                    <div className="text-lg font-extrabold text-rose-300 font-mono mt-0.5">
                      %{formatNumberTR(activeBus.consensus_score_pct, 0)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Fazla: +{formatNumberTR(activeBus.excess_fuel, 1)} {activeBus.fuel_unit}
                    </div>
                  </div>
                </div>

                {/* Karne Sekmeleri */}
                <div className="inline-flex p-1 rounded-xl bg-slate-950 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => setDossierTab('overview')}
                    className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                      dossierTab === 'overview'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Aylık Yakıt & Algoritma Karnesi
                  </button>
                  <button
                    type="button"
                    onClick={() => setDossierTab('operations')}
                    className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                      dossierTab === 'operations'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Hatlar ({dossier.routes.length}) & Şoförler ({dossier.drivers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDossierTab('refuels')}
                    className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                      dossierTab === 'refuels'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Son İkmaller ({dossier.recent_refuels.length})
                  </button>
                </div>

                {dossierTab === 'overview' && (
                  <div className="space-y-5">
                    <div className="rounded-[20px] border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                          Aylık Yakıt Tüketim Dağılımı ({activeBus.fuel_unit})
                        </h4>
                        <span className="text-xs text-slate-400 font-mono">
                          İstasyonlar: {activeBus.stations_visited || 'Merkez'}
                        </span>
                      </div>
                      {dossier.monthly_fuel.length > 0 ? (
                        <div className="h-[210px] w-full">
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
                                  borderRadius: '12px',
                                  fontSize: '12px',
                                }}
                              />
                              <Bar
                                dataKey="volume"
                                name={`Toplam (${activeBus.fuel_unit})`}
                                fill={activeBus.fuel_type === 'CNG' ? '#06b6d4' : '#f59e0b'}
                                radius={[6, 6, 0, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <div className="py-8 text-center text-xs text-slate-500">
                          Bu araç için henüz aylık yakıt serisi bulunmuyor.
                        </div>
                      )}
                    </div>

                    <div className="rounded-[20px] border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 text-emerald-400" />
                        Saha Bulguları & 5 Matematiksel Model Sonucu (Detaylı Teknik Çıktı)
                      </h4>

                      {dossier.inspection_reasons_tr.length > 0 ? (
                        <ul className="space-y-1.5 text-xs text-slate-200 pt-0.5">
                          {dossier.inspection_reasons_tr.map((rsn, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                              <span>{humanizeInspectionReasonTR(rsn)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="flex items-center gap-2 text-xs text-emerald-300">
                          <CheckCircle2 className="w-4 h-4" /> Seçili dönemde tüm kontroller aracın
                          olağan tüketim sınırları içinde.
                        </div>
                      )}

                      {activeBus.distinct_algorithms.length > 0 &&
                        (() => {
                          const envCtx = buildEnvironmentalContextTR(
                            activeBus.fuel_type,
                            activeBus.distinct_algorithms
                          );
                          return (
                            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 space-y-2 text-xs">
                              <div className="font-bold text-amber-300 flex items-center gap-1.5">
                                <CloudSun className="w-3.5 h-3.5" />
                                Olası Doğal / Çevresel Faktörler ve Veri Kapsamı
                              </div>
                              <ul className="list-disc pl-4 space-y-1 text-slate-300 leading-relaxed">
                                {envCtx.naturalFactors.map((nf, i) => (
                                  <li key={i}>{nf}</li>
                                ))}
                              </ul>
                              <div className="pt-1.5 border-t border-slate-800/80 text-[11px] text-slate-400 flex items-start gap-1.5">
                                <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                                <span>{envCtx.missingDataCaveat}</span>
                              </div>
                            </div>
                          );
                        })()}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        {activeDetectors.map((det) => {
                          const hit = activeBus.distinct_algorithms.includes(det.key);
                          return (
                            <div
                              key={det.key}
                              className={`px-3 py-2 rounded-xl border flex items-center justify-between text-xs ${
                                hit
                                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                                  : 'bg-slate-950/70 border-slate-800 text-slate-400'
                              }`}
                            >
                              <span className="font-semibold">{det.shortTitle}</span>
                              <span className="font-mono text-[11px] font-bold">
                                {hit ? '⚠️ UYARI' : '✓ Temiz'}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 flex items-start gap-2.5 text-xs text-amber-200">
                        <Wrench className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <strong className="text-amber-300">Önerilen Saha Kontrolü: </strong>
                          {activeBus.recommended_action_tr}
                        </div>
                      </div>
                    </div>

                    {Object.keys(dossier.extra_attributes).length > 0 && (
                      <div className="rounded-[20px] border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                          Esnek Şema ile Yakalanan Ek Dosya Bilgileri
                        </h4>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {Object.entries(dossier.extra_attributes)
                            .slice(0, 9)
                            .map(([k, v]) => (
                              <div
                                key={k}
                                className="rounded-lg bg-slate-950/80 border border-slate-800 px-3 py-2 text-xs"
                              >
                                <div className="text-[10px] text-slate-500 truncate">{k}</div>
                                <div className="font-mono text-slate-200 font-semibold truncate">
                                  {String(v)}
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {dossierTab === 'operations' && (
                  <div className="space-y-5">
                    <div className="rounded-[20px] border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                        <Route className="w-4 h-4 text-cyan-400" /> Görev Yaptığı Hatlar & Yolcu
                        Yoğunluğu
                      </h4>
                      {dossier.routes.length === 0 ? (
                        <p className="text-xs text-slate-400">
                          Bu araç için henüz hat kırılımı yüklenmedi.
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="text-slate-400 border-b border-slate-800">
                              <tr>
                                <th className="py-2 pr-3">Hat ID</th>
                                <th className="py-2 pr-3">Uzunluk</th>
                                <th className="py-2 pr-3">12 Gün Sefer</th>
                                <th className="py-2 pr-3">9 Ay Tahmini Yolcu</th>
                                <th className="py-2 pr-3">9 Ay Tahmini KM</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/60">
                              {dossier.routes.map((rt, i) => (
                                <tr key={`${rt.route_id}-${i}`} className="text-slate-200">
                                  <td className="py-2 pr-3 font-mono font-bold text-cyan-300">
                                    {rt.route_id}{' '}
                                    {rt.route_no ? (
                                      <span className="text-slate-500 font-normal">
                                        ({rt.route_no})
                                      </span>
                                    ) : null}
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
                      )}
                    </div>

                    <div className="rounded-[20px] border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                        <Users className="w-4 h-4 text-indigo-400" /> Şoför Kullanım Dağılımı
                      </h4>
                      {dossier.drivers.length === 0 ? (
                        <p className="text-xs text-slate-400">
                          Bu araç için henüz şoför kullanım kaydı bulunmuyor.
                        </p>
                      ) : (
                        <div className="overflow-x-auto max-h-64">
                          <table className="w-full text-left text-xs">
                            <thead className="text-slate-400 border-b border-slate-800 sticky top-0 bg-slate-900">
                              <tr>
                                <th className="py-2 pr-3">Şoför Kodu</th>
                                <th className="py-2 pr-3">Sefer</th>
                                <th className="py-2 pr-3">Taşınan Yolcu</th>
                                <th className="py-2 pr-3">Sefer KM</th>
                                <th className="py-2 pr-3">Aktif Gün</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/60">
                              {dossier.drivers.map((dr, i) => (
                                <tr key={`${dr.driver_code}-${i}`} className="text-slate-200">
                                  <td className="py-2 pr-3 font-mono font-bold text-indigo-300">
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
                      )}
                    </div>
                  </div>
                )}

                {dossierTab === 'refuels' && (
                  <div className="rounded-[20px] border border-slate-800 bg-slate-900/70 p-5 space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      Son İkmal Hareketleri
                    </h4>
                    {dossier.recent_refuels.length === 0 ? (
                      <p className="text-xs text-slate-400">İkmal kaydı bulunamadı.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="text-slate-400 border-b border-slate-800">
                            <tr>
                              <th className="py-2 pr-3">Tarih / Zaman</th>
                              <th className="py-2 pr-3">İstasyon / Garaj</th>
                              <th className="py-2 pr-3">Miktar</th>
                              <th className="py-2 pr-3">Sayaç KM</th>
                              <th className="py-2 pr-3">Hesaplanan Ölçüt</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/60">
                            {dossier.recent_refuels.map((tx) => (
                              <tr key={tx.tx_id} className="text-slate-200">
                                <td className="py-2 pr-3 font-mono">{tx.timestamp_label}</td>
                                <td className="py-2 pr-3">{tx.location_name}</td>
                                <td className="py-2 pr-3 font-mono font-bold text-white">
                                  {formatNumberTR(tx.volume, 1)} {tx.unit}
                                </td>
                                <td className="py-2 pr-3 font-mono text-slate-400">
                                  {tx.odometer_km
                                    ? `${Math.round(tx.odometer_km).toLocaleString('tr-TR')} km`
                                    : '—'}
                                </td>
                                <td className="py-2 pr-3 font-mono text-emerald-300">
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
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
