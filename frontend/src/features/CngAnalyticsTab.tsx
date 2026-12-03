import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Gauge } from 'lucide-react';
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

export function CngAnalyticsTab(): React.ReactElement {
  const [selectedAnomaly, setSelectedAnomaly] = useState<AnomalyItem | null>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState<number | null>(null);

  const vehiclesQuery = useQuery({
    queryKey: ['vehicles', 'CNG'],
    queryFn: () => apiClient.getVehicles({ fuelType: 'CNG', limit: 300 }),
  });

  const anomaliesQuery = useQuery({
    queryKey: ['anomalies', 'CNG'],
    queryFn: () => apiClient.getAnomalies('CNG', { limit: 400 }),
  });

  useEffect(() => {
    const firstAnom = anomaliesQuery.data?.items[0];
    if (firstAnom && !selectedAnomaly) {
      setSelectedAnomaly(firstAnom);
      setSelectedVehicleId(firstAnom.vehicle_id);
    } else if (!selectedVehicleId && vehiclesQuery.data?.items[0]) {
      setSelectedVehicleId(vehiclesQuery.data.items[0].id);
    }
  }, [anomaliesQuery.data, vehiclesQuery.data, selectedAnomaly, selectedVehicleId]);

  const spcQuery = useQuery({
    queryKey: ['cng-spc', selectedVehicleId],
    queryFn: () => apiClient.getCngSpcSeries(selectedVehicleId!),
    enabled: selectedVehicleId !== null,
  });

  const columns = useMemo<ColumnDef<AnomalyItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_number',
        header: 'Karsan Plaka',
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
          <span className="font-mono font-bold text-cyan-300">
            {(Number(info.getValue()) * 100).toFixed(1)}
          </span>
        ),
      },
      {
        id: 'consumption',
        header: 'm³ / 100 km',
        cell: (info) => {
          const val = info.row.original.context['consumption_m3_per_100km'] as number | undefined;
          return <span className="font-mono">{formatNumberTR(val ?? null, 1)}</span>;
        },
      },
      {
        accessorKey: 'estimated_excess_fuel',
        header: 'Fazla Gaz (m³)',
        cell: (info) => (
          <span className="font-mono text-amber-300">
            {formatNumberTR(Number(info.getValue()), 1)}
          </span>
        ),
      },
      {
        id: 'rules',
        header: 'Tetiklenen Kurallar',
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Gauge className="w-4 h-4 text-cyan-400" />
              Karsan CNG Gerçek Seyir Tüketimi (m³/100 km), Shewhart 3σ SPC ve EWMA Arıza Grafiği
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Ardışık geçerli sayaç farklarından hesaplanan gerçek tüketim ve sinsi mekanik arıza
              eğrisi
            </p>
          </div>
          <select
            aria-label="CNG Aracı Seçin"
            value={selectedVehicleId ?? ''}
            onChange={(e) => setSelectedVehicleId(Number(e.target.value))}
            className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-100"
          >
            {(vehiclesQuery.data?.items ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.plate_number} ({v.current_garage})
              </option>
            ))}
          </select>
        </div>

        <div className="h-[290px] w-full">
          {spcQuery.data && spcQuery.data.points.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={spcQuery.data.points}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="refuel_date" stroke="#94a3b8" fontSize={11} />
                <YAxis stroke="#94a3b8" fontSize={11} domain={['auto', 'auto']} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <ReferenceLine
                  y={spcQuery.data.spc_ucl}
                  stroke="#f43f5e"
                  strokeDasharray="5 5"
                  label={{
                    value: `UCL 3σ (${spcQuery.data.spc_ucl})`,
                    fill: '#fda4af',
                    fontSize: 11,
                  }}
                />
                <ReferenceLine
                  y={spcQuery.data.baseline_mean}
                  stroke="#10b981"
                  strokeDasharray="3 3"
                  label={{
                    value: `Baz Ort. (${spcQuery.data.baseline_mean})`,
                    fill: '#6ee7b7',
                    fontSize: 11,
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="consumption_m3_per_100km"
                  name="Gerçek Tüketim (m³/100km)"
                  stroke="#38bdf8"
                  strokeWidth={2}
                  dot={{ r: 2.5 }}
                />
                <Line
                  type="monotone"
                  dataKey="ewma_value"
                  name="EWMA Sinsi Trend"
                  stroke="#f59e0b"
                  strokeWidth={2.5}
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              Grafik için CNG araç verisi bekleniyor...
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-400" />
            CNG Anomali Listesi ({(anomaliesQuery.data?.total ?? 0).toLocaleString('tr-TR')} Tespit)
          </h3>
          <VirtualDataTable
            data={anomaliesQuery.data?.items ?? []}
            columns={columns}
            heightPx={380}
            onRowClick={(row) => {
              setSelectedAnomaly(row);
              setSelectedVehicleId(row.vehicle_id);
            }}
            selectedRowPredicate={(row) => selectedAnomaly?.id === row.id}
            emptyMessage="CNG filosunda şüpheli tüketim kaydı bulunamadı."
          />
        </div>

        <div>
          <ShapInspectorCard anomaly={selectedAnomaly} unitLabel="m³" />
        </div>
      </div>
    </div>
  );
}
