import React, { createContext, useContext, useMemo, useState } from 'react';

export type TimeRangePreset = 'ALL' | '7D' | '30D' | '90D' | 'CUSTOM';

export interface TimeWindowParams {
  startDate?: string;
  endDate?: string;
}

interface TimeFilterContextValue {
  preset: TimeRangePreset;
  setPreset: (next: TimeRangePreset) => void;
  customStart: string;
  customEnd: string;
  setCustomStart: (val: string) => void;
  setCustomEnd: (val: string) => void;
  minDataDate: string | null;
  maxDataDate: string | null;
  setDatasetBounds: (minDate: string | null, maxDate: string | null) => void;
  timeWindow: TimeWindowParams;
  activeRangeLabelTR: string;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return isoDate;
  }
  const dt = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function formatShortDateTR(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

const DEFAULT_TIME_FILTER: TimeFilterContextValue = {
  preset: 'ALL',
  setPreset: () => undefined,
  customStart: '',
  customEnd: '',
  setCustomStart: () => undefined,
  setCustomEnd: () => undefined,
  minDataDate: null,
  maxDataDate: null,
  setDatasetBounds: () => undefined,
  timeWindow: {},
  activeRangeLabelTR: 'Tüm Dönem',
};

const TimeFilterContext = createContext<TimeFilterContextValue>(DEFAULT_TIME_FILTER);

export function TimeFilterProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const [preset, setPresetState] = useState<TimeRangePreset>('ALL');
  const [customStart, setCustomStart] = useState<string>('');
  const [customEnd, setCustomEnd] = useState<string>('');
  const [minDataDate, setMinDataDate] = useState<string | null>(null);
  const [maxDataDate, setMaxDataDate] = useState<string | null>(null);

  const setDatasetBounds = (minDt: string | null, maxDt: string | null): void => {
    if (minDt && minDt !== minDataDate) setMinDataDate(minDt);
    if (maxDt && maxDt !== maxDataDate) setMaxDataDate(maxDt);
  };

  const setPreset = (next: TimeRangePreset): void => {
    setPresetState(next);
    if (next === 'CUSTOM' && !customEnd && maxDataDate) {
      setCustomEnd(maxDataDate);
      setCustomStart(shiftIsoDate(maxDataDate, -29));
    }
  };

  const { timeWindow, activeRangeLabelTR } = useMemo(() => {
    const anchorEnd = maxDataDate ?? new Date().toISOString().slice(0, 10);

    if (preset === 'ALL') {
      const boundsSuffix =
        minDataDate && maxDataDate
          ? ` (${formatShortDateTR(minDataDate)} – ${formatShortDateTR(maxDataDate)})`
          : '';
      return {
        timeWindow: {},
        activeRangeLabelTR: `Tüm Dönem${boundsSuffix}`,
      };
    }

    if (preset === '7D' || preset === '30D' || preset === '90D') {
      const daysBack = preset === '7D' ? 6 : preset === '30D' ? 29 : 89;
      let start = shiftIsoDate(anchorEnd, -daysBack);
      if (minDataDate && start < minDataDate) {
        start = minDataDate;
      }
      const title = preset === '7D' ? 'Son 7 Gün' : preset === '30D' ? 'Son 30 Gün' : 'Son 90 Gün';
      return {
        timeWindow: { startDate: start, endDate: anchorEnd },
        activeRangeLabelTR: `${title} (${formatShortDateTR(start)} – ${formatShortDateTR(anchorEnd)})`,
      };
    }

    const validStart = customStart.trim() || undefined;
    const validEnd = customEnd.trim() || undefined;
    if (validStart && validEnd && validStart > validEnd) {
      return {
        timeWindow: { startDate: validEnd, endDate: validStart },
        activeRangeLabelTR: `${formatShortDateTR(validEnd)} – ${formatShortDateTR(validStart)}`,
      };
    }
    return {
      timeWindow: { startDate: validStart, endDate: validEnd },
      activeRangeLabelTR:
        validStart || validEnd
          ? `${validStart ? formatShortDateTR(validStart) : '...'} – ${
              validEnd ? formatShortDateTR(validEnd) : '...'
            }`
          : 'Özel Tarih Aralığı',
    };
  }, [preset, customStart, customEnd, minDataDate, maxDataDate]);

  const ctxValue: TimeFilterContextValue = {
    preset,
    setPreset,
    customStart,
    customEnd,
    setCustomStart,
    setCustomEnd,
    minDataDate,
    maxDataDate,
    setDatasetBounds,
    timeWindow,
    activeRangeLabelTR,
  };

  return <TimeFilterContext.Provider value={ctxValue}>{children}</TimeFilterContext.Provider>;
}

export function useTimeFilter(): TimeFilterContextValue {
  return useContext(TimeFilterContext);
}
