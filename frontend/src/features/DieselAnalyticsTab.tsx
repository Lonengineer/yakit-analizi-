import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Clock, Flame } from 'lucide-react';
import { apiClient } from '../api/client';
import type { AnomalyItem } from '../api/types';
import { VirtualDataTable } from '../components/VirtualDataTable';
import { ShapInspectorCard } from '../components/ShapInspectorCard';
import {
  formatNumberTR,
  ruleLabelTR,
  severityBadgeClass,
  severityLabelTR,
} from '../lib/formatters';

export function DieselAnalyticsTab(): React.ReactElement {
  const [selectedAnomaly, setSelectedAnomaly] = useState<AnomalyItem | null>(null);

  const anomaliesQuery = useQuery({
    queryKey: ['anomalies', 'DIESEL'],
    queryFn: () => apiClient.getAnomalies('DIESEL', { limit: 400 }),
  });

  const heatmapQuery = useQuery({
    queryKey: ['diesel-heatmap'],
    queryFn: () => apiClient.getStationHeatmap(),
  });

  useEffect(() => {
    const first = anomaliesQuery.data?.items[0];
    if (first && !selectedAnomaly) {
      setSelectedAnomaly(first);
    }
  }, [anomaliesQuery.data, selectedAnomaly]);

  const heatmapMatrix = useMemo(() => {
    const cells = heatmapQuery.data ?? [];
    const stations = Array.from(new Set(cells.map((c) => c.station_name)));
    const maxCnt = Math.max(...cells.map((c) => c.tx_count), 1);
    const lookup = new Map<string, number>();
    for (const c of cells) {
      lookup.set(`${c.station_name}|${c.hour_of_day}`, c.tx_count);
    }
    return { stations, maxCnt, lookup };
  }, [heatmapQuery.data]);

  const columns = useMemo<ColumnDef<AnomalyItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_number',
        header: 'Mercedes Plaka',
        cell: (info) => (
          <span className="font-mono font-bold text-white">{String(info.getValue())}</span>
        ),
      },
      {
        accessorKey: 'severity',
        header: 'Şiddet',
        cell: (info) => {
          const s = String(info.getValue());
          return (
            <span
              className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${severityBadgeClass(s)}`}
            >
              {severityLabelTR(s)}
            </span>
          );
        },
      },
      {
        accessorKey: 'ml_risk_score',
        header: 'ML Risk',
        cell: (info) => (
          <span className="font-mono font-bold text-amber-300">
            {(Number(info.getValue()) * 100).toFixed(1)}
          </span>
        ),
      },
      {
        id: 'volume',
        header: 'Litre',
        cell: (info) => {
          const v = info.row.original.context['volume_liters'] as number | undefined;
          return <span className="font-mono">{formatNumberTR(v ?? null, 1)} L</span>;
        },
      },
      {
        id: 'delta_h',
        header: 'Önceki Dolumdan Süre',
        cell: (info) => {
          const dh = info.row.original.context['delta_hours'] as number | null | undefined;
          return (
            <span className="font-mono text-xs">
              {dh !== null && dh !== undefined ? `${formatNumberTR(dh, 1)} saat` : 'İlk Kayıt'}
            </span>
          );
        },
      },
      {
        id: 'rules',
        header: 'Denetim Bulgusu',
        cell: (info) => (
          <span className="text-xs text-slate-300">
            {info.row.original.triggered_rules.map(ruleLabelTR).join(', ')}
          </span>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400" />
            İstasyon × 24 Saat Dolum Yoğunluk ve Gece Mesai Dışı (00:00-05:00) Isı Haritası
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Sabah vardiya kuyruklarını ve gece yarısı olağan dışı pompa hareketlerini gösterir
          </p>
        </div>

        {heatmapMatrix.stations.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            İstasyon yoğunluk matrisi için Motorin verisi bekleniyor...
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
                        hr < 5 ? 'text-rose-400' : 'text-slate-400'
                      }`}
                    >
                      {String(hr).padStart(2, '0')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {heatmapMatrix.stations.map((st) => (
                  <tr key={st} className="border-t border-slate-800/60">
                    <td className="py-2 pr-3 font-medium text-slate-200 whitespace-nowrap">{st}</td>
                    {Array.from({ length: 24 }, (_, hr) => {
                      const cnt = heatmapMatrix.lookup.get(`${st}|${hr}`) ?? 0;
                      const intensity = cnt / heatmapMatrix.maxCnt;
                      const isNightCell = hr < 5 && cnt > 0;
                      const bg =
                        cnt === 0
                          ? 'bg-slate-950 text-slate-700'
                          : isNightCell
                            ? 'bg-rose-500/40 text-rose-100 border border-rose-500/60'
                            : intensity > 0.65
                              ? 'bg-amber-500/45 text-amber-100'
                              : intensity > 0.3
                                ? 'bg-emerald-500/30 text-emerald-100'
                                : 'bg-slate-800 text-slate-300';
                      return (
                        <td key={hr} className="p-0.5">
                          <div
                            title={`${st} - Saat ${String(hr).padStart(2, '0')}:00 -> ${cnt} ikmal`}
                            className={`h-7 rounded flex items-center justify-center font-mono text-[11px] ${bg}`}
                          >
                            {cnt > 0 ? cnt : '·'}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <Flame className="w-4 h-4 text-amber-400" />
            Motorin (Mercedes-Benz) Süre & Gece Dolumu Anomalileri (
            {(anomaliesQuery.data?.total ?? 0).toLocaleString('tr-TR')} Tespit)
          </h3>
          <VirtualDataTable
            data={anomaliesQuery.data?.items ?? []}
            columns={columns}
            heightPx={380}
            onRowClick={(row) => setSelectedAnomaly(row)}
            selectedRowPredicate={(row) => selectedAnomaly?.id === row.id}
            emptyMessage="Motorin filosunda şüpheli ikmal tespit edilmedi."
          />
        </div>

        <div>
          <ShapInspectorCard anomaly={selectedAnomaly} unitLabel="L" />
        </div>
      </div>
    </div>
  );
}
