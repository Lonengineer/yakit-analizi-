import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Bus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CloudSun,
  Eye,
  Filter,
  Flame,
  Gauge,
  Info,
  RotateCcw,
  Search,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { AnomalyItem, FuelType, VehicleWorkbenchRank } from '../api/types';
import { AnnotatedCngChart, AnnotatedDieselChart } from '../components/AnnotatedCharts';
import { FleetComparisonTooltip, getBarFillByStatus } from '../components/ChartTooltips';
import { ChartSkeleton } from '../components/MotionPrimitives';
import { ShapInspectorCard } from '../components/ShapInspectorCard';
import { VirtualDataTable } from '../components/VirtualDataTable';
import {
  buildEnvironmentalContextTR,
  CNG_DETECTORS,
  DIESEL_DETECTORS,
  formatNumberTR,
  getAlgorithmTranslatorTR,
  humanizeInspectionReasonTR,
  ruleHumanBadgeTR,
  severityBadgeClass,
  severityLabelTR,
} from '../lib/formatters';
import { useTheme } from '../lib/ThemeContext';
import { useTimeFilter } from '../lib/TimeFilterContext';

interface AnomalyWorkbenchViewProps {
  initialFuelType?: FuelType;
  initialVehicleId?: number | null;
  initialSeverityFilter?: string;
  focusKey?: number;
}

export function AnomalyWorkbenchView({
  initialFuelType = 'CNG',
  initialVehicleId = null,
  initialSeverityFilter = 'ALL',
  focusKey = 0,
}: AnomalyWorkbenchViewProps): React.ReactElement {
  const { chartPalette } = useTheme();
  const { timeWindow } = useTimeFilter();

  const [fuelType, setFuelType] = useState<FuelType>(initialFuelType);
  const [selectedVehicleIds, setSelectedVehicleIds] = useState<number[]>(
    initialVehicleId ? [initialVehicleId] : []
  );
  const [inspectedVehicle, setInspectedVehicle] = useState<VehicleWorkbenchRank | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busSearch, setBusSearch] = useState('');
  const [selectedAnomaly, setSelectedAnomaly] = useState<AnomalyItem | null>(null);
  const [singleChartMode, setSingleChartMode] = useState<'primary' | 'secondary'>('primary');
  const [chartPage, setChartPage] = useState<number>(0);
  const [ruleFilter, setRuleFilter] = useState<string>('ALL');
  const [minConsensus, setMinConsensus] = useState<number>(1);
  const [severityFilter, setSeverityFilter] = useState<string>(initialSeverityFilter);
  const chartPageSize = 25;

  useEffect(() => {
    setFuelType(initialFuelType);
    setSelectedVehicleIds(initialVehicleId ? [initialVehicleId] : []);
    setInspectedVehicle(null);
    setSelectedAnomaly(null);
    setRuleFilter('ALL');
    setMinConsensus(1);
    setSeverityFilter(initialSeverityFilter);
    setChartPage(0);
  }, [initialFuelType, initialVehicleId, initialSeverityFilter, focusKey]);

  const handleFuelSwitch = (next: FuelType): void => {
    if (next === fuelType) return;
    setFuelType(next);
    setSelectedVehicleIds([]);
    setInspectedVehicle(null);
    setSelectedAnomaly(null);
    setSingleChartMode('primary');
    setRuleFilter('ALL');
    setMinConsensus(1);
    setSeverityFilter('ALL');
    setChartPage(0);
  };

  const fleetListQuery = useQuery({
    queryKey: [
      'workbench-fleet-all',
      fuelType,
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () => apiClient.getWorkbenchSummary(fuelType, [], timeWindow),
  });

  const summaryQuery = useQuery({
    queryKey: [
      'workbench-summary',
      fuelType,
      selectedVehicleIds,
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () => apiClient.getWorkbenchSummary(fuelType, selectedVehicleIds, timeWindow),
  });

  const activeSingleId =
    inspectedVehicle?.vehicle_id ??
    (selectedVehicleIds.length === 1 ? selectedVehicleIds[0]! : null);

  const effectiveAnomalyScopeIds = inspectedVehicle
    ? [inspectedVehicle.vehicle_id]
    : selectedVehicleIds;

  const anomaliesQuery = useQuery({
    queryKey: [
      'workbench-anomalies',
      fuelType,
      effectiveAnomalyScopeIds,
      ruleFilter,
      minConsensus,
      severityFilter,
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () =>
      apiClient.getAnomalies(fuelType, {
        vehicleIds: effectiveAnomalyScopeIds,
        rule: ruleFilter === 'ALL' ? undefined : ruleFilter,
        minConsensus,
        severity: severityFilter === 'ALL' ? undefined : severityFilter,
        startDate: timeWindow.startDate,
        endDate: timeWindow.endDate,
        limit: 400,
      }),
  });

  const cngSpcQuery = useQuery({
    queryKey: [
      'cng-spc-single',
      activeSingleId,
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () => apiClient.getCngSpcSeries(activeSingleId!, timeWindow),
    enabled: fuelType === 'CNG' && activeSingleId !== null,
  });

  const dieselTimelineQuery = useQuery({
    queryKey: [
      'diesel-timeline-single',
      activeSingleId,
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () => apiClient.getDieselTimelineSeries(activeSingleId!, timeWindow),
    enabled: fuelType === 'DIESEL' && activeSingleId !== null,
  });

  useEffect(() => {
    const items = anomaliesQuery.data?.items ?? [];
    if (items.length > 0) {
      if (!selectedAnomaly || !items.some((x) => x.id === selectedAnomaly.id)) {
        setSelectedAnomaly(items[0]!);
      }
    } else {
      setSelectedAnomaly(null);
    }
  }, [anomaliesQuery.data, selectedAnomaly]);

  const allVehicles = useMemo(
    () => fleetListQuery.data?.vehicle_rankings ?? [],
    [fleetListQuery.data]
  );

  const activeDossierVehicle = useMemo(() => {
    if (inspectedVehicle) return inspectedVehicle;
    if (selectedVehicleIds.length === 1) {
      return allVehicles.find((v) => v.vehicle_id === selectedVehicleIds[0]) ?? null;
    }
    return null;
  }, [inspectedVehicle, selectedVehicleIds, allVehicles]);

  const activeEnvContext = useMemo(
    () =>
      activeDossierVehicle
        ? buildEnvironmentalContextTR(fuelType, activeDossierVehicle.distinct_algorithms)
        : null,
    [activeDossierVehicle, fuelType]
  );

  const filteredPickerBuses = useMemo(() => {
    if (!busSearch.trim()) return allVehicles;
    const q = busSearch.trim().toUpperCase();
    return allVehicles.filter(
      (v) => v.plate_number.toUpperCase().includes(q) || v.garage_name.toUpperCase().includes(q)
    );
  }, [allVehicles, busSearch]);

  const toggleVehicle = (id: number): void => {
    setInspectedVehicle(null);
    setSelectedVehicleIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const detectors = fuelType === 'CNG' ? CNG_DETECTORS : DIESEL_DETECTORS;
  const summary = summaryQuery.data;
  const unitLabel = fuelType === 'CNG' ? 'm³' : 'L';

  const recommendedBuses = useMemo(
    () =>
      (summary?.vehicle_rankings ?? []).filter(
        (v) => v.inspection_status === 'INSPECTION_RECOMMENDED'
      ),
    [summary]
  );

  /* Özet tabloda teknik algoritma isimleri yerine herkesin anlayacağı sade durum etiketleri gösterilir */
  const tableColumns = useMemo<ColumnDef<AnomalyItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_number',
        header: 'Plaka',
        cell: (info) => (
          <span className="font-mono font-bold text-white">{String(info.getValue())}</span>
        ),
      },
      {
        accessorKey: 'severity',
        header: 'Öncelik',
        cell: (info) => {
          const s = String(info.getValue());
          return (
            <span
              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${severityBadgeClass(
                s
              )}`}
            >
              {severityLabelTR(s)}
            </span>
          );
        },
      },
      {
        id: 'key_metric',
        header: fuelType === 'CNG' ? 'Tüketim (m³/100km)' : 'Alınan Litre & Süre',
        meta: { align: 'right' },
        cell: (info) => {
          const ctx = info.row.original.context;
          if (fuelType === 'CNG') {
            const c = ctx['consumption_m3_per_100km'] as number | undefined;
            return <span className="font-mono">{formatNumberTR(c ?? null, 1)} m³</span>;
          }
          const dh = ctx['delta_hours'] as number | null | undefined;
          const vl = ctx['volume_liters'] as number | undefined;
          return (
            <span className="font-mono text-xs">
              {formatNumberTR(vl ?? null, 0)} L ·{' '}
              {dh !== null && dh !== undefined ? `${formatNumberTR(dh, 1)} sa sonra` : 'İlk kayıt'}
            </span>
          );
        },
      },
      {
        accessorKey: 'estimated_excess_fuel',
        header: `Fazla (${unitLabel})`,
        meta: { align: 'right' },
        cell: (info) => (
          <span className="font-mono text-amber-300 font-semibold">
            +{formatNumberTR(Number(info.getValue()), 1)} {unitLabel}
          </span>
        ),
      },
      {
        id: 'plain_situation',
        header: 'Gözlenen Olağan Dışı Durum',
        cell: (info) => {
          const uniqueHuman = Array.from(
            new Set(info.row.original.triggered_rules.map((r) => ruleHumanBadgeTR(r)))
          );
          return (
            <div className="flex flex-wrap gap-1">
              {uniqueHuman.slice(0, 3).map((label) => (
                <span
                  key={label}
                  className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800/90 text-slate-200 border border-slate-700/70"
                >
                  {label}
                </span>
              ))}
            </div>
          );
        },
      },
      {
        id: 'inspect_tx',
        header: 'İnceleme',
        cell: (info) => {
          const row = info.row.original;
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedAnomaly(row);
              }}
              className="btn-glass-inspect"
            >
              <Eye className="w-3 h-3 text-cyan-400" />
              <span>Detaylı İncele</span>
            </button>
          );
        },
      },
    ],
    [fuelType, unitLabel]
  );

  const hasActiveAnomalyFilter =
    ruleFilter !== 'ALL' || minConsensus > 1 || severityFilter !== 'ALL';

  return (
    <div className="space-y-6">
      {/* 1. Yakıt Tipi ve Kapsam Seçim Başlığı */}
      <div className="rounded-[22px] border border-slate-800 bg-slate-900/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex p-1 rounded-2xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => handleFuelSwitch('CNG')}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition ${
                fuelType === 'CNG'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Gauge className="w-4 h-4" />
              CNG · Karsan Filosu
            </button>
            <button
              type="button"
              onClick={() => handleFuelSwitch('DIESEL')}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition ${
                fuelType === 'DIESEL'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Flame className="w-4 h-4" />
              Motorin · Mercedes-Benz Filosu
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setInspectedVehicle(null);
                setSelectedVehicleIds([]);
              }}
              className={`px-3.5 py-2 rounded-full text-xs font-semibold border transition ${
                selectedVehicleIds.length === 0 && !inspectedVehicle
                  ? 'bg-emerald-500 text-slate-950 border-emerald-500 font-bold'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              Tüm Filo ({summary?.total_fleet_count ?? 0})
            </button>

            <button
              type="button"
              onClick={() => {
                setInspectedVehicle(null);
                const recIds = allVehicles
                  .filter((v) => v.inspection_status === 'INSPECTION_RECOMMENDED')
                  .map((v) => v.vehicle_id);
                if (recIds.length > 0) setSelectedVehicleIds(recIds);
              }}
              className="px-3.5 py-2 rounded-full text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/35 transition"
            >
              İnceleme Önerilenleri Seç (
              {allVehicles.filter((v) => v.inspection_status === 'INSPECTION_RECOMMENDED').length})
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setPickerOpen((o) => !o)}
                className="btn-glass-inspect"
              >
                <Bus className="w-3.5 h-3.5 text-indigo-400" />
                <span>
                  Otobüs Seç (
                  {selectedVehicleIds.length === 0 ? 'Genel' : selectedVehicleIds.length})
                </span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {pickerOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl liquid-popover z-30 p-3.5 space-y-3">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={busSearch}
                      onChange={(e) => setBusSearch(e.target.value)}
                      placeholder="Plaka ara..."
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-400"
                    />
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
                    {filteredPickerBuses.map((bus) => {
                      const checked = selectedVehicleIds.includes(bus.vehicle_id);
                      const isRec = bus.inspection_status === 'INSPECTION_RECOMMENDED';
                      return (
                        <button
                          key={bus.vehicle_id}
                          type="button"
                          onClick={() => toggleVehicle(bus.vehicle_id)}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs transition ${
                            checked
                              ? 'bg-indigo-500/20 text-white border border-indigo-500/40'
                              : 'hover:bg-slate-800 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border ${
                                checked
                                  ? 'bg-indigo-500 border-indigo-400 text-white'
                                  : 'border-slate-600'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <span className="font-mono font-semibold">{bus.plate_number}</span>
                          </div>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                              isRec
                                ? 'bg-rose-500/20 text-rose-300'
                                : bus.inspection_status === 'WATCHLIST'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {isRec
                              ? 'İnceleme Önerisi'
                              : bus.inspection_status === 'WATCHLIST'
                                ? 'İzlemede'
                                : 'Normal'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setSelectedVehicleIds([])}
                      className="text-xs text-slate-400 hover:text-white"
                    >
                      Temizle
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickerOpen(false)}
                      className="px-3 py-1 rounded-lg bg-indigo-500 text-white text-xs font-semibold"
                    >
                      Uygula
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {(selectedVehicleIds.length > 0 || inspectedVehicle) && (
          <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {selectedVehicleIds.map((vid) => {
                const found = allVehicles.find((b) => b.vehicle_id === vid);
                if (!found) return null;
                return (
                  <span
                    key={vid}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/35 text-xs font-mono text-indigo-200"
                  >
                    {found.plate_number}
                    <button
                      type="button"
                      onClick={() => toggleVehicle(vid)}
                      className="hover:text-rose-300"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setInspectedVehicle(null);
                  setSelectedVehicleIds([]);
                }}
                className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Tüm Filoya Dön
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. SADE DİLDE İNCELEME ÖNERİLEN OTOBÜSLER VEYA TEKİL DETAYLI İNCELEME DOSYASI */}
      {!activeDossierVehicle ? (
        <>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 text-rose-400" />
                  Saha Kontrolü Önerilen Otobüsler ({recommendedBuses.length})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Aşağıdaki araçlarda kendi geçmişine veya emsal otobüslere göre belirgin tüketim /
                  dolum farkı görüldü. <strong>Detaylı İncele</strong> ile hem doğal/çevresel
                  ihtimalleri hem de EWMA, Shewhart ve CUSUM gibi matematiksel model sonuçlarını
                  görebilirsiniz.
                </p>
              </div>
            </div>

            {recommendedBuses.length === 0 ? (
              <div className="rounded-[22px] border border-emerald-500/30 bg-emerald-950/15 p-6 flex items-center gap-3 text-sm text-emerald-200">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                Seçili kapsamda saha incelemesi gerektiren belirgin bir yakıt sapması bulunmuyor.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {recommendedBuses.map((bus) => {
                  const envInfo = buildEnvironmentalContextTR(fuelType, bus.distinct_algorithms);
                  const uniqueHumanBadges = Array.from(
                    new Set(bus.distinct_algorithms.map((alg) => ruleHumanBadgeTR(alg)))
                  );
                  const mainReason =
                    envInfo.plainSummaryBullets[0] ??
                    humanizeInspectionReasonTR(
                      bus.inspection_reasons_tr[0] ?? bus.recommended_action_tr
                    );

                  return (
                    <div
                      key={bus.vehicle_id}
                      className="card-interactive rounded-[22px] border border-rose-500/35 bg-slate-900/85 p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-base font-extrabold text-white">
                              {bus.plate_number}
                            </span>
                            <span className="text-[11px] text-slate-400">{bus.garage_name}</span>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />{' '}
                            {fuelType === 'CNG' ? 'Yüksek Sarfiyat' : 'Dolum Sıklığı / Miktar'}
                          </span>
                        </div>

                        {/* Sade, Jargonsuz Neden İncelenmeli Özeti */}
                        <p className="text-xs text-slate-200 leading-relaxed">{mainReason}</p>

                        {/* Teknik terim yerine herkesin anladığı saha etiketleri */}
                        <div className="flex flex-wrap gap-1.5">
                          {uniqueHumanBadges.map((badge) => (
                            <span
                              key={badge}
                              className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-200 border border-slate-700"
                            >
                              • {badge}
                            </span>
                          ))}
                        </div>

                        {/* Çevresel / Doğal Neden Hatırlatması */}
                        <div className="rounded-[12px] bg-slate-950/75 border border-slate-800/90 px-3 py-2 text-[11px] text-slate-400 leading-snug flex items-start gap-2">
                          <CloudSun className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                          <span>{envInfo.shortNaturalHint}</span>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-800 flex items-center justify-between">
                        <div className="text-xs text-slate-400">
                          {bus.anomaly_count}/{bus.tx_count} dolum · Fazla:{' '}
                          <strong className="text-amber-300 font-mono">
                            +{bus.excess_fuel} {unitLabel}
                          </strong>
                        </div>
                        <button
                          type="button"
                          data-testid={`anomaly-bus-inspect-${bus.vehicle_id}`}
                          onClick={() => setInspectedVehicle(bus)}
                          className="btn-glass-inspect"
                        >
                          <Eye className="w-3.5 h-3.5 text-rose-400" />
                          <span>Detaylı İncele</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Kapsamdaki Tüm Otobüslerin Karşılaştırma Grafiği */}
          <div className="card-interactive rounded-[22px] border border-slate-800 bg-slate-900/80 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Filo Emsal Karşılaştırma Grafiği (Detaylı İncelemek İçin Çubuğa Tıklayın)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {fuelType === 'CNG'
                    ? 'Kesikli çizgi filo emsal ortalamasını (m³/100km), kırmızı çubuklar ise inceleme önerilen otobüsleri gösterir'
                    : 'Kesikli çizgi filo ortalama dolum aralığını (saat), kırmızı çubuklar ise kısa aralıkla/fazla dolum yapılan araçları gösterir'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> İnceleme (
                  {summary?.inspection_recommended_vehicle_count ?? 0})
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> İzlemede (
                  {summary?.watchlist_vehicle_count ?? 0})
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      fuelType === 'CNG' ? 'bg-cyan-400' : 'bg-emerald-400'
                    }`}
                  />{' '}
                  Normal
                </span>

                {(summary?.vehicle_rankings.length ?? 0) > chartPageSize && (
                  <div className="inline-flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-2 py-1">
                    <button
                      type="button"
                      disabled={chartPage === 0}
                      onClick={() => setChartPage((p) => Math.max(0, p - 1))}
                      aria-label="Önceki otobüs grubu"
                      className="p-0.5 text-slate-300 hover:text-white disabled:opacity-30"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="font-mono text-[11px] text-slate-300">
                      {chartPage * chartPageSize + 1}–
                      {Math.min(
                        (chartPage + 1) * chartPageSize,
                        summary?.vehicle_rankings.length ?? 0
                      )}{' '}
                      / {summary?.vehicle_rankings.length ?? 0}
                    </span>
                    <button
                      type="button"
                      disabled={
                        (chartPage + 1) * chartPageSize >= (summary?.vehicle_rankings.length ?? 0)
                      }
                      onClick={() => setChartPage((p) => p + 1)}
                      aria-label="Sonraki otobüs grubu"
                      className="p-0.5 text-slate-300 hover:text-white disabled:opacity-30"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="h-[270px] w-full">
              {(summary?.vehicle_rankings.length ?? 0) > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={summary!.vehicle_rankings.slice(
                      chartPage * chartPageSize,
                      (chartPage + 1) * chartPageSize
                    )}
                    margin={{ top: 14, right: 16, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={chartPalette.grid}
                      vertical={false}
                    />
                    <XAxis dataKey="plate_number" stroke={chartPalette.axis} fontSize={11} />
                    <YAxis
                      stroke={chartPalette.axis}
                      fontSize={11}
                      unit={fuelType === 'CNG' ? ' m³' : ' sa'}
                      width={58}
                    />
                    <Tooltip content={<FleetComparisonTooltip fuelType={fuelType} />} />
                    {(() => {
                      const vals = summary!.vehicle_rankings
                        .map((v) => v.primary_metric_value)
                        .filter((v) => v > 0)
                        .sort((a, b) => a - b);
                      const fleetMed =
                        vals.length > 0 ? vals[Math.floor(vals.length / 2)]! : undefined;
                      return fleetMed ? (
                        <ReferenceLine
                          y={fleetMed}
                          stroke={chartPalette.baselineRef}
                          strokeDasharray="5 4"
                          strokeWidth={1.5}
                          label={{
                            value: `Filo Emsal Ort: ${formatNumberTR(fleetMed, 1)} ${fuelType === 'CNG' ? 'm³/100km' : 'saat'}`,
                            fill: chartPalette.axis,
                            fontSize: 10,
                            fontWeight: 600,
                            position: 'insideTopRight',
                          }}
                        />
                      ) : null;
                    })()}
                    <Bar
                      dataKey="primary_metric_value"
                      name={
                        fuelType === 'CNG' ? 'Ort. Tüketim (m³/100km)' : 'Ort. Dolum Aralığı (Saat)'
                      }
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                      cursor="pointer"
                      isAnimationActive={false}
                      onClick={(barData) => {
                        const vid = (barData as { vehicle_id?: number })?.vehicle_id;
                        const found = allVehicles.find((v) => v.vehicle_id === vid);
                        if (found) setInspectedVehicle(found);
                      }}
                    >
                      {summary!.vehicle_rankings
                        .slice(chartPage * chartPageSize, (chartPage + 1) * chartPageSize)
                        .map((entry) => (
                          <Cell
                            key={entry.vehicle_id}
                            fill={getBarFillByStatus(entry.inspection_status, fuelType)}
                          />
                        ))}
                    </Bar>
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <ChartSkeleton
                  heightClass="h-full"
                  label="Filo karşılaştırma grafiği hazırlanıyor"
                />
              )}
            </div>
          </div>
        </>
      ) : (
        /* DETAYLI İNCELE DOSYASI: 1) Sade Saha Özeti, 2) Çevresel Faktörler & Veri Sınırı, 3) Shewhart/EWMA/CUSUM Teknik Modeller */
        <div className="animate-scene-in rounded-[22px] border border-indigo-500/40 bg-slate-900 p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-3">
                <span className="font-mono text-2xl font-extrabold text-white">
                  {activeDossierVehicle.plate_number}
                </span>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold border ${
                    activeDossierVehicle.inspection_status === 'INSPECTION_RECOMMENDED'
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                      : activeDossierVehicle.inspection_status === 'WATCHLIST'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  }`}
                >
                  {activeDossierVehicle.inspection_status === 'INSPECTION_RECOMMENDED'
                    ? '⚠️ SAHA KONTROLÜ ÖNERİLİR'
                    : activeDossierVehicle.inspection_status === 'WATCHLIST'
                      ? 'ÖNLEYİCİ İZLEME'
                      : 'NORMAL SEYİR'}
                </span>
                <span className="text-xs text-slate-400">
                  {activeDossierVehicle.garage_name} · {activeDossierVehicle.tx_count} İkmal Kaydı
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Ortak Model Güveni:{' '}
                <strong className="text-rose-300 font-mono">
                  %{activeDossierVehicle.consensus_score_pct}
                </strong>{' '}
                · Hesaplanan Fazla Yakıt:{' '}
                <strong className="text-amber-300 font-mono">
                  +{activeDossierVehicle.excess_fuel} {unitLabel}
                </strong>
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setInspectedVehicle(null);
                if (selectedVehicleIds.length === 1) setSelectedVehicleIds([]);
              }}
              className="btn-glass-inspect"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Filo Listesine Dön</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Sol 2 Sütun: Sade Gerekçe + Olası Doğal/Çevresel Faktörler ve Eksik Veri Uyarısı */}
            <div className="lg:col-span-2 space-y-4">
              <div className="rounded-[16px] bg-slate-950/90 border border-slate-800 p-5 space-y-3">
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-emerald-400" />
                  Detaylı Teknik İnceleme Kanıt Özeti (Ne Gözlendi?)
                </h4>

                {activeDossierVehicle.inspection_reasons_tr.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Bu otobüste olağan dışı bir tüketim veya dolum düzeni saptanmadı.
                  </p>
                ) : (
                  <ul className="space-y-2 text-xs text-slate-200 leading-relaxed">
                    {activeDossierVehicle.inspection_reasons_tr.map((reason, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="w-5 h-5 rounded-full bg-rose-500/20 text-rose-300 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span>{humanizeInspectionReasonTR(reason)}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-3 pt-3 border-t border-slate-800 flex items-start gap-2.5 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-xl p-3">
                  <Wrench className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block text-amber-300 mb-0.5">Önerilen Saha Kontrolü:</strong>
                    {activeDossierVehicle.recommended_action_tr}
                  </div>
                </div>
              </div>

              {/* Olası Doğal / Çevresel Faktörler & Veri Yeterliliği Kutusu */}
              {activeEnvContext && (
                <div
                  data-testid="environmental-caveats-card"
                  className="rounded-[16px] bg-slate-950/90 border border-amber-500/25 p-5 space-y-3"
                >
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <CloudSun className="w-4 h-4 text-amber-400" />
                    Bu Durumu Doğal Olarak Yaratabilecek Çevresel & İşletme Faktörleri
                  </h4>
                  <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed list-disc pl-4">
                    {activeEnvContext.naturalFactors.map((nf, i) => (
                      <li key={i}>{nf}</li>
                    ))}
                  </ul>
                  <div className="pt-2.5 border-t border-slate-800/80 flex items-start gap-2 text-[11px] text-slate-400">
                    <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <span>{activeEnvContext.missingDataCaveat}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Sağ Sütun: Algoritma Tercümanı (Saha Anlamı + Grafikte Nasıl Okunur?) */}
            <div className="surface-subtle p-5 space-y-2.5">
              <h4 className="text-sm font-bold text-[var(--text-primary)]">
                Algoritma Tercümanı ve 5 Kontrol Sonucu
              </h4>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Her kontrolün sahada ne anlama geldiği ve aşağıdaki grafikte nereye bakmanız
                gerektiği:
              </p>
              <div className="space-y-2 pt-1">
                {detectors.map((det) => {
                  const triggered = activeDossierVehicle.distinct_algorithms.includes(det.key);
                  const trans = getAlgorithmTranslatorTR(det.key);
                  return (
                    <div
                      key={det.key}
                      className={`px-3 py-2.5 rounded-lg border space-y-1 text-xs ${
                        triggered ? 'badge-critical' : 'surface-card text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-[var(--text-primary)]">
                            {trans.everydayTitleTR}
                          </div>
                          <div className="text-[10px] opacity-80">{det.shortTitle}</div>
                        </div>
                        <span className="font-mono text-[11px] font-bold shrink-0">
                          {triggered ? '⚠️ UYARI' : '✓ Normal'}
                        </span>
                      </div>
                      <p className="text-[11px] leading-snug">{det.subtitle}</p>
                      {triggered && (
                        <p className="text-[10px] font-medium pt-1 border-t border-current/15">
                          Grafikte: {trans.chartHowToReadTR}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Aracın Açıklamalı ve Renkli Bölgeli Zaman Serisi Grafiği */}
          <div className="surface-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-[var(--text-primary)]">
                  {activeDossierVehicle.plate_number} — Grafik Üzerinden Görsel Risk ve Sınır
                  İncelemesi
                </h4>
                {fuelType === 'CNG' && cngSpcQuery.data && (
                  <div
                    data-testid="spc-expert-params"
                    className="text-[11px] font-mono text-[var(--text-secondary)] mt-0.5"
                  >
                    Normal Ortalama: {formatNumberTR(cngSpcQuery.data.baseline_mean, 1)} m³/100km ·
                    Üst Sınır (Aşım = Fazla Tüketim): {formatNumberTR(cngSpcQuery.data.spc_ucl, 1)}{' '}
                    m³/100km · Kalıcı Birikim Eşiği: {formatNumberTR(cngSpcQuery.data.cusum_ucl, 1)}
                  </div>
                )}
                {fuelType === 'DIESEL' && dieselTimelineQuery.data && (
                  <div className="text-[11px] font-mono text-[var(--text-secondary)] mt-0.5">
                    Normal Dolum Medyanı:{' '}
                    {formatNumberTR(dieselTimelineQuery.data.median_liters, 0)} L · Güvenli En Kısa
                    Süre: {formatNumberTR(dieselTimelineQuery.data.min_safe_interval_hours, 0)} saat
                  </div>
                )}
              </div>
              <div className="inline-flex p-1 rounded-lg surface-subtle text-xs">
                <button
                  type="button"
                  onClick={() => setSingleChartMode('primary')}
                  className={`px-3 py-1.5 rounded-md font-semibold transition ${
                    singleChartMode === 'primary'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {fuelType === 'CNG'
                    ? 'Tüketim ve Sınır Aşımı (m³/100 km)'
                    : 'Dolum Aralığı — Kısa Süreli Alım Kontrolü (Saat)'}
                </button>
                <button
                  type="button"
                  onClick={() => setSingleChartMode('secondary')}
                  className={`px-3 py-1.5 rounded-md font-semibold transition ${
                    singleChartMode === 'secondary'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {fuelType === 'CNG'
                    ? 'Biriken Fazla Yakıt Testi (Kalıcı Artış)'
                    : 'Alınan Miktar — Fazla Dolum Kontrolü (Litre)'}
                </button>
              </div>
            </div>

            <div>
              {fuelType === 'CNG' && cngSpcQuery.data ? (
                <AnnotatedCngChart
                  points={cngSpcQuery.data.points}
                  baselineMean={cngSpcQuery.data.baseline_mean}
                  spcUcl={cngSpcQuery.data.spc_ucl}
                  cusumUcl={cngSpcQuery.data.cusum_ucl}
                  mode={singleChartMode === 'primary' ? 'consumption' : 'cusum'}
                  heightClass="h-[280px]"
                  showReadingGuide={true}
                />
              ) : fuelType === 'DIESEL' && dieselTimelineQuery.data ? (
                <AnnotatedDieselChart
                  points={dieselTimelineQuery.data.points}
                  medianLiters={dieselTimelineQuery.data.median_liters}
                  minSafeIntervalHours={dieselTimelineQuery.data.min_safe_interval_hours}
                  mode={singleChartMode === 'primary' ? 'interval' : 'volume'}
                  heightClass="h-[280px]"
                  showReadingGuide={true}
                />
              ) : (
                <ChartSkeleton heightClass="h-[270px]" label="Araç zaman serisi yükleniyor" />
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. Sade Durum Filtreleri + Olağan Dışı Dolum Kayıtları + Tekil Fiş Detaylı İnceleme */}
      <div className="space-y-3">
        <div
          data-testid="anomaly-filter-toolbar"
          className="rounded-[22px] border border-slate-800 bg-slate-900/80 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-white inline-flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-indigo-400" />
              Durum Türü ve Çoklu Doğrulama Filtresi
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-0.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px]">
                {(
                  [
                    { val: 1, label: 'Tüm Kayıtlar' },
                    { val: 2, label: '2+ Kanıtla Doğrulanan' },
                    { val: 3, label: '3+ Güçlü Doğrulama' },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.val}
                    type="button"
                    data-testid={`consensus-chip-${c.val}`}
                    onClick={() => setMinConsensus(c.val)}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                      minConsensus === c.val
                        ? 'bg-indigo-500 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Şiddet Filtresi"
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-indigo-400"
              >
                <option value="ALL">Tüm Öncelikler</option>
                <option value="CRITICAL">Yalnızca KRİTİK</option>
                <option value="HIGH">YÜKSEK</option>
                <option value="MEDIUM">ORTA</option>
              </select>

              {hasActiveAnomalyFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setRuleFilter('ALL');
                    setMinConsensus(1);
                    setSeverityFilter('ALL');
                  }}
                  className="text-[11px] text-rose-300 hover:text-white font-semibold px-2 py-1"
                >
                  Filtreyi Sıfırla
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="rule-chip-ALL"
              onClick={() => setRuleFilter('ALL')}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                ruleFilter === 'ALL'
                  ? 'bg-emerald-500 text-slate-950 border-emerald-500 font-bold'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              Tüm Durumlar ({summary?.anomaly_count ?? 0})
            </button>
            {detectors.map((det) => {
              const cnt = summary?.detector_counts?.[det.key] ?? 0;
              const active = ruleFilter === det.key;
              return (
                <button
                  key={det.key}
                  type="button"
                  data-testid={`rule-chip-${det.key}`}
                  title={`${det.humanTitle} (${det.shortTitle})`}
                  onClick={() => setRuleFilter(active ? 'ALL' : det.key)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 transition ${
                    active
                      ? 'bg-indigo-500 text-white border-indigo-400 font-bold'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <span>{det.humanTitle}</span>
                  <span className="font-mono text-[10px] opacity-80">({cnt})</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-2.5">
            <h3 className="text-sm font-bold text-white">
              {activeDossierVehicle
                ? `${activeDossierVehicle.plate_number} Plakalı Aracın Olağan Dışı Dolum Kayıtları`
                : 'Kapsamdaki Olağan Dışı Dolum Kayıtları'}{' '}
              ({(anomaliesQuery.data?.total ?? 0).toLocaleString('tr-TR')})
            </h3>
            <VirtualDataTable
              data={anomaliesQuery.data?.items ?? []}
              columns={tableColumns}
              heightPx={360}
              rowHeightPx={50}
              exportFileName={`anomali_kayitlari_${fuelType.toLowerCase()}.csv`}
              onRowClick={(row) => setSelectedAnomaly(row)}
              selectedRowPredicate={(row) => selectedAnomaly?.id === row.id}
              emptyMessage="Seçili filtre kriterlerine uyan olağan dışı dolum kaydı bulunmadı."
            />
          </div>

          <div>
            <ShapInspectorCard anomaly={selectedAnomaly} unitLabel={unitLabel} />
          </div>
        </div>
      </div>
    </div>
  );
}
