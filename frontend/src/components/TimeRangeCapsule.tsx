import React, { useEffect, useRef, useState } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Calendar, ChevronDown, ChevronUp } from 'lucide-react';
import { type TimeRangePreset, useTimeFilter } from '../lib/TimeFilterContext';

const TIME_PRESETS: { id: TimeRangePreset; label: string }[] = [
  { id: 'ALL', label: 'Tüm Dönem' },
  { id: '7D', label: 'Son 7 Gün' },
  { id: '30D', label: 'Son 30 Gün' },
  { id: '90D', label: 'Son 90 Gün' },
  { id: 'CUSTOM', label: 'Özel Tarih' },
];

interface TimeRangeCapsuleProps {
  defaultExpanded?: boolean;
}

export function TimeRangeCapsule({
  defaultExpanded = false,
}: TimeRangeCapsuleProps): React.ReactElement {
  const {
    preset,
    setPreset,
    customStart,
    customEnd,
    setCustomStart,
    setCustomEnd,
    minDataDate,
    maxDataDate,
    activeRangeLabelTR,
  } = useTimeFilter();

  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!expanded || defaultExpanded) return;
    const handleOutside = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    const handleEsc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setExpanded(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [expanded, defaultExpanded]);

  return (
    <div ref={containerRef} data-testid="global-time-filter-bar" className="relative inline-block">
      <Tooltip.Provider delayDuration={200}>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            <button
              type="button"
              data-testid="time-capsule-toggle"
              aria-expanded={expanded}
              aria-haspopup="dialog"
              aria-label={`İnceleme dönemi filtresi: ${activeRangeLabelTR}`}
              onClick={() => setExpanded((prev) => !prev)}
              className="btn-secondary px-3 py-1.5 text-xs max-w-full"
            >
              <Calendar className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
              <span
                className="truncate max-w-[190px] sm:max-w-[270px] font-semibold text-[var(--text-primary)]"
                data-testid="active-range-badge"
              >
                {activeRangeLabelTR}
              </span>
              {expanded ? (
                <ChevronUp className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              )}
            </button>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              side="bottom"
              align="start"
              sideOffset={6}
              className="z-50 surface-popover px-2.5 py-1.5 text-xs text-[var(--text-primary)] max-w-xs"
            >
              Seçili dönem: {activeRangeLabelTR}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>

      {expanded && (
        <div
          role="region"
          aria-label="Tarih aralığı seçimi"
          data-testid="time-filter-popover"
          className={`${
            defaultExpanded ? 'mt-2 w-72' : 'absolute right-0 mt-1.5 w-72 sm:w-80 z-40'
          } surface-popover p-3 space-y-2.5 animate-scene-in`}
        >
          <div className="text-[11px] text-[var(--text-secondary)] border-b border-[var(--border-subtle)] pb-2">
            <span className="font-semibold text-[var(--text-primary)] block">Aktif Dönem</span>
            <span className="font-mono break-words" data-testid="time-filter-full-range-text">
              {activeRangeLabelTR}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {TIME_PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`time-preset-${item.id}`}
                  aria-pressed={active}
                  onClick={() => {
                    setPreset(item.id);
                    if (item.id !== 'CUSTOM' && !defaultExpanded) {
                      setExpanded(false);
                    }
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition ${
                    item.id === 'ALL' ? 'col-span-2' : ''
                  } ${
                    active
                      ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)] font-semibold'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {preset === 'CUSTOM' && (
            <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]">
              <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                <span className="font-medium">Başlangıç Tarihi</span>
                <input
                  type="date"
                  aria-label="Başlangıç Tarihi"
                  data-testid="custom-start-date"
                  value={customStart}
                  min={minDataDate ?? undefined}
                  max={maxDataDate ?? undefined}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="w-full control-input px-2.5 py-1.5 text-xs font-mono"
                />
              </label>
              <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                <span className="font-medium">Bitiş Tarihi</span>
                <input
                  type="date"
                  aria-label="Bitiş Tarihi"
                  data-testid="custom-end-date"
                  value={customEnd}
                  min={minDataDate ?? undefined}
                  max={maxDataDate ?? undefined}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="w-full control-input px-2.5 py-1.5 text-xs font-mono"
                />
              </label>
              {!defaultExpanded && (
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    data-testid="time-custom-apply-btn"
                    onClick={() => setExpanded(false)}
                    className="btn-primary py-1 px-3 text-xs"
                  >
                    Tamam
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
