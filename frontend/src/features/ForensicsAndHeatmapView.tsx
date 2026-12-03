import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Droplets,
  Eye,
  Hash,
  X,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { StationHourCell } from '../api/types';
import { formatNumberTR } from '../lib/formatters';
import { useTimeFilter } from '../lib/TimeFilterContext';
import { BenfordForensicsTab } from './BenfordForensicsTab';

interface ForensicsAndHeatmapViewProps {
  onNavigateDieselAnomalies?: () => void;
}

export function ForensicsAndHeatmapView({
  onNavigateDieselAnomalies,
}: ForensicsAndHeatmapViewProps): React.ReactElement {
  const { timeWindow } = useTimeFilter();
  const [metricMode, setMetricMode] = useState<'count' | 'liters'>('count');
  const [showNightBreakdown, setShowNightBreakdown] = useState<boolean>(false);
  const [selectedCell, setSelectedCell] = useState<{
    station: string;
    hour: number;
  } | null>(null);

  const heatmapQuery = useQuery({
    queryKey: ['diesel-heatmap', timeWindow.startDate ?? 'ALL', timeWindow.endDate ?? 'ALL'],
    queryFn: () => apiClient.getStationHeatmap(timeWindow),
  });

  const heatmapMatrix = useMemo(() => {
    const cells = heatmapQuery.data ?? [];
    const stations = Array.from(new Set(cells.map((c) => c.station_name)));
    const maxCnt = Math.max(...cells.map((c) => c.tx_count), 1);
    const maxLiters = Math.max(...cells.map((c) => c.total_liters), 1);
    const lookup = new Map<string, StationHourCell>();
    const stationTotals = new Map<
      string,
      { tx: number; liters: number; nightTx: number; nightLiters: number }
    >();

    for (const c of cells) {
      lookup.set(`${c.station_name}|${c.hour_of_day}`, c);
      const prev = stationTotals.get(c.station_name) ?? {
        tx: 0,
        liters: 0,
        nightTx: 0,
        nightLiters: 0,
      };
      const isNight = c.hour_of_day < 5;
      stationTotals.set(c.station_name, {
        tx: prev.tx + c.tx_count,
        liters: prev.liters + c.total_liters,
        nightTx: prev.nightTx + (isNight ? c.tx_count : 0),
        nightLiters: prev.nightLiters + (isNight ? c.total_liters : 0),
      });
    }
    return { stations, maxCnt, maxLiters, lookup, stationTotals };
  }, [heatmapQuery.data]);

  const activeCellDetail = useMemo(() => {
    if (!selectedCell) return null;
    const cell = heatmapMatrix.lookup.get(`${selectedCell.station}|${selectedCell.hour}`);
    const stTotal = heatmapMatrix.stationTotals.get(selectedCell.station) ?? {
      tx: 0,
      liters: 0,
      nightTx: 0,
      nightLiters: 0,
    };
    const txCount = cell?.tx_count ?? 0;
    const liters = cell?.total_liters ?? 0;
    const avgLiters = txCount > 0 ? liters / txCount : 0;
    const sharePct = stTotal.liters > 0 ? (liters / stTotal.liters) * 100 : 0;
    const isNight = selectedCell.hour < 5;

    return {
      station: selectedCell.station,
      hour: selectedCell.hour,
      hourRange: `${String(selectedCell.hour).padStart(2, '0')}:00 – ${String(
        selectedCell.hour
      ).padStart(2, '0')}:59`,
      txCount,
      liters,
      avgLiters,
      sharePct,
      isNight,
    };
  }, [selectedCell, heatmapMatrix]);

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
          İstasyon Yoğunluk ve Fiş Doğallık Analizi
        </h2>
        <p className="text-xs text-[var(--text-secondary)] mt-1">
          İstasyonlarda hangi saatlerde yoğunlaşma olduğunu (özellikle 00:00–05:00 gece sefer dışı
          saatleri) ve pompa fiş rakamlarında yapay yığılma bulunup bulunmadığını sade dille
          gösterir
        </p>
      </div>

      <BenfordForensicsTab />

      <div className="surface-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[var(--series-diesel)]" />
              İstasyon × 24 Saat Dolum Yoğunluk ve Gece Mesai Dışı (00:00–05:00) Isı Haritası
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              İlk 5 sütun (00–04) kırmızı çerçeveli gece sefer dışı bölgesini, koyu kutular ise
              yoğun dolum saatlerini gösterir. Detay için herhangi bir saat kutusuna tıklayın.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="heatmap-detail-inspect-btn"
              onClick={() => setShowNightBreakdown((prev) => !prev)}
              className="btn-glass-inspect"
            >
              <Eye className="w-3.5 h-3.5 text-rose-400" />
              <span>
                {showNightBreakdown ? 'Gece Oranlarını Gizle' : 'Gece Oranlarını Detaylı İncele'}
              </span>
            </button>

            <div className="inline-flex p-1 rounded-2xl bg-slate-950 border border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setMetricMode('count')}
                className={`px-3 py-1.5 rounded-xl font-semibold inline-flex items-center gap-1.5 transition ${
                  metricMode === 'count'
                    ? 'bg-emerald-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Hash className="w-3.5 h-3.5" /> İşlem Adedi
              </button>
              <button
                type="button"
                onClick={() => setMetricMode('liters')}
                className={`px-3 py-1.5 rounded-xl font-semibold inline-flex items-center gap-1.5 transition ${
                  metricMode === 'liters'
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Droplets className="w-3.5 h-3.5" /> Toplam Litre
              </button>
            </div>
          </div>
        </div>

        {heatmapMatrix.stations.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            İstasyon yoğunluk matrisi için veri bekleniyor...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="text-slate-400">
                  <th className="text-left py-2 pr-3 font-medium">İstasyon</th>
                  {Array.from({ length: 24 }, (_, hr) => (
                    <th
                      key={hr}
                      className={`px-1 py-1 text-center font-mono ${
                        hr < 5 ? 'text-rose-400 font-bold' : 'text-slate-400'
                      }`}
                    >
                      {String(hr).padStart(2, '0')}
                    </th>
                  ))}
                  {showNightBreakdown && (
                    <th className="pl-3 py-1 text-right font-mono text-rose-300">Gece Payı</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {heatmapMatrix.stations.map((st) => {
                  const stTot = heatmapMatrix.stationTotals.get(st);
                  const nightRatioPct =
                    stTot && stTot.tx > 0 ? (stTot.nightTx / stTot.tx) * 100 : 0;

                  return (
                    <tr key={st} className="border-t border-slate-800/60">
                      <td className="py-2 pr-3 font-semibold text-slate-200 whitespace-nowrap">
                        {st}
                      </td>
                      {Array.from({ length: 24 }, (_, hr) => {
                        const cell = heatmapMatrix.lookup.get(`${st}|${hr}`);
                        const cnt = cell?.tx_count ?? 0;
                        const liters = cell?.total_liters ?? 0;
                        const intensity =
                          metricMode === 'count'
                            ? cnt / heatmapMatrix.maxCnt
                            : liters / heatmapMatrix.maxLiters;
                        const isNightCell = hr < 5 && cnt > 0;
                        const isSelected =
                          selectedCell?.station === st && selectedCell?.hour === hr;

                        const bg =
                          cnt === 0
                            ? 'bg-slate-950 text-slate-500 hover:bg-slate-900'
                            : isNightCell
                              ? 'bg-rose-500/25 text-rose-200 border border-rose-500/50 hover:bg-rose-500/40'
                              : intensity > 0.65
                                ? 'bg-amber-500/30 text-amber-200 border border-amber-500/40 hover:bg-amber-500/45'
                                : intensity > 0.25
                                  ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-500/35 hover:bg-emerald-500/35'
                                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700';

                        const displayText =
                          cnt === 0
                            ? '·'
                            : metricMode === 'count'
                              ? String(cnt)
                              : liters >= 1000
                                ? `${(liters / 1000).toFixed(1)}k`
                                : String(Math.round(liters));

                        return (
                          <td key={hr} className="p-0.5">
                            <button
                              type="button"
                              data-testid={`heatmap-cell-${st}-${hr}`}
                              onClick={() => setSelectedCell({ station: st, hour: hr })}
                              title={`${st} · ${String(hr).padStart(2, '0')}:00 → ${cnt} işlem (${formatNumberTR(liters, 0)} L)`}
                              className={`w-full min-w-[30px] h-7 rounded-md flex items-center justify-center font-mono text-[10px] font-semibold transition ${bg} ${
                                isSelected ? 'ring-2 ring-emerald-500 scale-105 z-10 relative' : ''
                              }`}
                            >
                              {displayText}
                            </button>
                          </td>
                        );
                      })}
                      {showNightBreakdown && (
                        <td className="pl-3 py-2 text-right font-mono text-[11px] whitespace-nowrap">
                          <span
                            className={
                              nightRatioPct > 5 ? 'text-rose-400 font-bold' : 'text-slate-400'
                            }
                          >
                            %{formatNumberTR(nightRatioPct, 1)} ({stTot?.nightTx ?? 0} fiş)
                          </span>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Hücreye Tıklandığında Açılan Saat & İstasyon Detaylı İnceleme Kartı */}
        {activeCellDetail && (
          <div
            data-testid="heatmap-selected-detail"
            className={`animate-scene-in rounded-[16px] border p-4 flex flex-wrap items-center justify-between gap-4 ${
              activeCellDetail.isNight && activeCellDetail.txCount > 0
                ? 'bg-rose-950/30 border-rose-500/40'
                : 'bg-slate-950/90 border-slate-800'
            }`}
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-sm text-white">{activeCellDetail.station}</span>
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-200">
                  Saat {activeCellDetail.hourRange}
                </span>
                {activeCellDetail.isNight && activeCellDetail.txCount > 0 ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40">
                    <AlertTriangle className="w-3 h-3" /> Gece Mesai Dışı Dolum Penceresi
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    <CheckCircle2 className="w-3 h-3" /> Standart Vardiya Penceresi
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300">
                Toplam <strong>{activeCellDetail.txCount} ikmal fişi</strong> · Çekilen Hacim:{' '}
                <strong className="font-mono text-amber-300">
                  {formatNumberTR(activeCellDetail.liters, 1)} L
                </strong>{' '}
                · İşlem Başına Ortalama:{' '}
                <strong className="font-mono text-white">
                  {formatNumberTR(activeCellDetail.avgLiters, 1)} L
                </strong>{' '}
                (İstasyon hacminin %{formatNumberTR(activeCellDetail.sharePct, 1)}&apos;i)
              </p>
            </div>

            <div className="flex items-center gap-2">
              {onNavigateDieselAnomalies && activeCellDetail.txCount > 0 && (
                <button
                  type="button"
                  onClick={onNavigateDieselAnomalies}
                  className="px-3.5 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 transition"
                >
                  Motorin Anomalilerinde İncele <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedCell(null)}
                aria-label="Detayı kapat"
                className="p-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
