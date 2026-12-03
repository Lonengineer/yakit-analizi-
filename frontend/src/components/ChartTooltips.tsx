import React from 'react';
import type { FuelType, VehicleWorkbenchRank } from '../api/types';
import { formatDateTR, formatNumberTR } from '../lib/formatters';

export function getBarFillByStatus(
  status: 'INSPECTION_RECOMMENDED' | 'WATCHLIST' | 'NORMAL' | string,
  fuelType: FuelType
): string {
  if (status === 'INSPECTION_RECOMMENDED') return '#f43f5e';
  if (status === 'WATCHLIST') return '#f59e0b';
  return fuelType === 'CNG' ? '#06b6d4' : '#10b981';
}

interface MicroMetricBarProps {
  value: number;
  max: number;
  tone?: 'cyan' | 'amber' | 'emerald' | 'indigo' | 'rose';
}

const TONE_CLASS_MAP: Record<NonNullable<MicroMetricBarProps['tone']>, string> = {
  cyan: 'bg-[var(--series-cng)]',
  amber: 'bg-[var(--series-diesel)]',
  emerald: 'bg-[var(--status-normal)]',
  indigo: 'bg-[var(--accent-primary)]',
  rose: 'bg-[var(--status-critical)]',
};

export function MicroMetricBar({
  value,
  max,
  tone = 'cyan',
}: MicroMetricBarProps): React.ReactElement {
  const safeMax = max > 0 ? max : 1;
  const pct = Math.min(100, Math.max(4, Math.round((Math.max(0, value) / safeMax) * 100)));
  return (
    <div
      data-testid="micro-metric-bar"
      className="w-24 h-1.5 rounded bg-[var(--bg-muted)] overflow-hidden mt-1 ml-auto"
    >
      <div
        data-testid="micro-metric-fill"
        style={{ width: `${pct}%` }}
        className={`h-full rounded ${TONE_CLASS_MAP[tone]}`}
      />
    </div>
  );
}

interface FleetComparisonTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: VehicleWorkbenchRank }>;
  fuelType: FuelType;
}

export function FleetComparisonTooltip({
  active,
  payload,
  fuelType,
}: FleetComparisonTooltipProps): React.ReactElement | null {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const bus = payload[0].payload;
  const isRec = bus.inspection_status === 'INSPECTION_RECOMMENDED';
  const isWatch = bus.inspection_status === 'WATCHLIST';
  const unit = fuelType === 'CNG' ? 'm³' : 'L';

  return (
    <div
      data-testid="fleet-glass-tooltip"
      className="surface-popover p-3.5 text-xs space-y-2 min-w-[220px]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-2">
        <div>
          <div className="font-mono font-bold text-sm text-[var(--text-primary)]">
            {bus.plate_number}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">{bus.garage_name}</div>
        </div>
        <span
          className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
            isRec ? 'badge-critical' : isWatch ? 'badge-warning' : 'badge-normal'
          }`}
        >
          {isRec ? '⚠️ İnceleme Önerisi' : isWatch ? 'Önleyici İzleme' : '✓ Normal'}
        </span>
      </div>

      <div className="space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">
            {fuelType === 'CNG' ? 'Ort. Tüketim:' : 'Ort. Dolum Aralığı:'}
          </span>
          <span className="font-mono font-bold text-[var(--text-primary)]">
            {formatNumberTR(bus.primary_metric_value, 1)} {fuelType === 'CNG' ? 'm³/100km' : 'saat'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">Uzlaşı Oranı:</span>
          <span className="font-mono font-bold text-[var(--text-primary)]">
            %{bus.consensus_score_pct}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">İşaretli Fiş / Fark:</span>
          <span className="font-mono font-semibold text-[var(--text-primary)]">
            {bus.anomaly_count} fiş (+{formatNumberTR(bus.excess_fuel, 1)} {unit})
          </span>
        </div>
      </div>

      <div className="pt-1.5 border-t border-[var(--border-subtle)] text-[11px] text-[var(--accent-ink)] font-medium">
        Detay dosyasını açmak için çubuğa tıklayın →
      </div>
    </div>
  );
}

interface SpcTimelineTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: Record<string, unknown> }>;
  fuelType: FuelType;
  baselineMean?: number;
}

export function SpcTimelineTooltip({
  active,
  payload,
  fuelType,
  baselineMean,
}: SpcTimelineTooltipProps): React.ReactElement | null {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const pt = payload[0].payload;

  if (fuelType === 'CNG') {
    const cons =
      typeof pt['consumption_m3_per_100km'] === 'number' ? pt['consumption_m3_per_100km'] : null;
    const vol = typeof pt['volume_m3'] === 'number' ? pt['volume_m3'] : 0;
    const dkm = typeof pt['delta_km'] === 'number' ? pt['delta_km'] : null;
    const diffPct =
      cons !== null && baselineMean && baselineMean > 0
        ? Math.round(((cons - baselineMean) / baselineMean) * 100)
        : null;

    return (
      <div
        data-testid="spc-glass-tooltip"
        className="surface-popover p-3.5 text-xs space-y-1.5 min-w-[210px] tabular-nums"
      >
        <div className="font-mono font-bold text-[var(--text-primary)] border-b border-[var(--border-subtle)] pb-1.5 flex items-center justify-between gap-2">
          <span>{formatDateTR(pt['refuel_date'], false)}</span>
          {diffPct !== null && diffPct > 10 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded badge-critical">
              +%{diffPct} baz üstü
            </span>
          )}
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-[var(--text-secondary)]">100 km Tüketim:</span>
          <span className="font-mono font-bold text-[var(--text-primary)]">
            {formatNumberTR(cons, 1)} m³
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-[var(--text-secondary)]">Alınan Gaz:</span>
          <span className="font-mono text-[var(--text-primary)]">{formatNumberTR(vol, 1)} m³</span>
        </div>
        {dkm !== null && (
          <div className="flex justify-between gap-3">
            <span className="text-[var(--text-secondary)]">Alınan Yol:</span>
            <span className="font-mono text-[var(--text-primary)]">
              +{formatNumberTR(dkm, 0)} km
            </span>
          </div>
        )}
      </div>
    );
  }

  const isNight = Boolean(pt['is_night_refuel']);
  const liters = typeof pt['volume_liters'] === 'number' ? pt['volume_liters'] : 0;
  const dh = typeof pt['delta_hours'] === 'number' ? pt['delta_hours'] : null;

  return (
    <div
      data-testid="spc-glass-tooltip"
      className="surface-popover p-3.5 text-xs space-y-1.5 min-w-[215px] tabular-nums"
    >
      <div className="font-mono font-bold text-[var(--text-primary)] border-b border-[var(--border-subtle)] pb-1.5 flex items-center justify-between gap-2">
        <span>{String(pt['short_label'] ?? '')}</span>
        {isNight && (
          <span className="text-[10px] px-1.5 py-0.5 rounded badge-critical">
            🌙 Gece Mesai Dışı
          </span>
        )}
      </div>
      <div className="flex justify-between gap-3">
        <span className="text-[var(--text-secondary)]">İstasyon:</span>
        <span className="text-[var(--text-primary)] font-medium truncate max-w-[130px]">
          {String(pt['station_name'] ?? '')}
        </span>
      </div>
      <div className="flex justify-between gap-3">
        <span className="text-[var(--text-secondary)]">Alınan Motorin:</span>
        <span className="font-mono font-bold text-[var(--text-primary)]">
          {formatNumberTR(liters, 1)} L
        </span>
      </div>
      <div className="flex justify-between gap-3">
        <span className="text-[var(--text-secondary)]">Önceki Dolumdan Süre:</span>
        <span className="font-mono text-[var(--text-primary)]">
          {dh !== null ? `${formatNumberTR(dh, 1)} saat` : 'İlk Kayıt'}
        </span>
      </div>
    </div>
  );
}
