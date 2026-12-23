import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Bus,
  Command,
  Database,
  Eye,
  Flame,
  Gauge,
  LayoutDashboard,
  Search,
  X,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { FleetCommandVehicle, FuelType } from '../api/types';
import { useTimeFilter } from '../lib/TimeFilterContext';

export type PaletteNavTarget = 'overview' | 'fleet' | 'datacenter';

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  onSelectSection: (section: PaletteNavTarget, fuel?: FuelType) => void;
  onOpenVehicleDossier: (vehicleId: number) => void;
  onOpenVehicleAnomaly?: (fuelType: FuelType, vehicleId: number) => void;
}

interface QuickActionItem {
  id: string;
  label: string;
  subtitle: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPaletteModal({
  open,
  onClose,
  onSelectSection,
  onOpenVehicleDossier,
}: CommandPaletteModalProps): React.ReactElement | null {
  const { timeWindow } = useTimeFilter();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const fleetQuery = useQuery({
    queryKey: ['fleet-command-center', timeWindow.startDate ?? 'ALL', timeWindow.endDate ?? 'ALL'],
    queryFn: () => apiClient.getFleetCommandCenter(timeWindow),
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const quickActions = useMemo<QuickActionItem[]>(
    () => [
      {
        id: 'nav-overview',
        label: 'Genel Bakış Panosuna Git',
        subtitle: 'Filo özeti, tüketim ve bütçe durumu',
        icon: <LayoutDashboard className="w-4 h-4 text-[var(--accent-ink)]" />,
        run: () => {
          onSelectSection('overview');
          onClose();
        },
      },
      {
        id: 'nav-fleet',
        label: 'Otobüsler (Tüm Filo)',
        subtitle: 'Liste / Kartlar görünümü ve plaka bazlı inceleme',
        icon: <Bus className="w-4 h-4 text-[var(--accent-ink)]" />,
        run: () => {
          onSelectSection('fleet');
          onClose();
        },
      },
      {
        id: 'nav-cng',
        label: 'CNG Otobüsleri Görüntüle',
        subtitle: 'CNG filosu risk durumu ve m³/100 km takibi',
        icon: <Gauge className="w-4 h-4 text-[var(--series-cng)]" />,
        run: () => {
          onSelectSection('fleet', 'CNG');
          onClose();
        },
      },
      {
        id: 'nav-diesel',
        label: 'Motorin Otobüsleri Görüntüle',
        subtitle: 'Motorin filosu risk durumu ve L/100 km takibi',
        icon: <Flame className="w-4 h-4 text-[var(--series-diesel)]" />,
        run: () => {
          onSelectSection('fleet', 'DIESEL');
          onClose();
        },
      },
      {
        id: 'nav-datacenter',
        label: 'Veri Merkezi ve Denetim',
        subtitle: 'Excel/CSV veri aktarımı ve %100 satır muhasebesi',
        icon: <Database className="w-4 h-4 text-[var(--accent-ink)]" />,
        run: () => {
          onSelectSection('datacenter');
          onClose();
        },
      },
    ],
    [onSelectSection, onClose]
  );

  const matchedVehicles = useMemo<FleetCommandVehicle[]>(() => {
    const items = fleetQuery.data?.items ?? [];
    const q = query.trim().toUpperCase();
    if (!q) return items.slice(0, 8);
    return items
      .filter((v) =>
        `${v.plate_number} ${v.brand} ${v.model} ${v.current_garage} ${v.stations_visited} ${v.route_codes_csv}`
          .toUpperCase()
          .includes(q)
      )
      .slice(0, 12);
  }, [fleetQuery.data, query]);

  const matchedActions = useMemo<QuickActionItem[]>(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    if (!q) return quickActions.slice(0, 4);
    return quickActions.filter((a) =>
      `${a.label} ${a.subtitle}`.toLocaleLowerCase('tr-TR').includes(q)
    );
  }, [quickActions, query]);

  const totalSelectable = matchedVehicles.length + matchedActions.length;

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (totalSelectable === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % totalSelectable);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + totalSelectable) % totalSelectable);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex < matchedVehicles.length) {
        const bus = matchedVehicles[activeIndex];
        if (bus) {
          onOpenVehicleDossier(bus.vehicle_id);
          onClose();
        }
      } else {
        const act = matchedActions[activeIndex - matchedVehicles.length];
        act?.run();
      }
    }
  };

  if (!open) return null;

  return (
    <div
      data-testid="command-palette-backdrop"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center pt-[10vh] px-4 animate-backdrop-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Hızlı Plaka ve Modül Arama Paleti"
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-[10px] surface-popover overflow-hidden animate-scene-in"
      >
        {/* Arama Girişi */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--border-default)]">
          <Search className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Plaka, garaj, hat kodu veya modül adı yazın..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            data-testid="command-palette-input"
          />
          <kbd className="hidden sm:inline-block px-2 py-0.5 text-[10px] font-mono rounded surface-subtle text-[var(--text-muted)]">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Aramayı kapat"
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sonuç Listesi */}
        <div className="max-h-[62vh] overflow-y-auto p-3 space-y-4">
          {matchedVehicles.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Otobüsler ({matchedVehicles.length})
              </div>
              {matchedVehicles.map((bus, idx) => {
                const selected = activeIndex === idx;
                const isRec = bus.inspection_status === 'INSPECTION_RECOMMENDED';
                return (
                  <div
                    key={bus.vehicle_id}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onOpenVehicleDossier(bus.vehicle_id);
                      onClose();
                    }}
                    className={`cursor-pointer rounded-lg px-3 py-2.5 flex items-center justify-between gap-3 transition border ${
                      selected
                        ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)]'
                        : 'hover:bg-[var(--bg-hover)] border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isRec
                            ? 'bg-[var(--status-critical)]'
                            : bus.inspection_status === 'WATCHLIST'
                              ? 'bg-[var(--status-warning)]'
                              : 'bg-[var(--status-normal)]'
                        }`}
                      />
                      <span className="font-mono font-bold text-sm text-[var(--text-primary)]">
                        {bus.plate_number}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          bus.fuel_type === 'CNG' ? 'badge-cng' : 'badge-diesel'
                        }`}
                      >
                        {bus.fuel_type === 'CNG' ? 'CNG' : 'Motorin'}
                      </span>
                      <span className="text-xs text-[var(--text-muted)] truncate">
                        {bus.current_garage}
                        {bus.route_codes_csv ? ` · ${bus.route_codes_csv}` : ''}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenVehicleDossier(bus.vehicle_id);
                        onClose();
                      }}
                      className="btn-secondary text-[11px] py-1 px-2.5 shrink-0"
                    >
                      <Eye className="w-3 h-3" /> İncele
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {matchedActions.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Hızlı Ekran Geçişleri
              </div>
              {matchedActions.map((act, idx) => {
                const globalIdx = matchedVehicles.length + idx;
                const selected = activeIndex === globalIdx;
                return (
                  <button
                    key={act.id}
                    type="button"
                    onMouseEnter={() => setActiveIndex(globalIdx)}
                    onClick={act.run}
                    className={`w-full text-left rounded-lg px-3 py-2.5 flex items-center justify-between gap-3 transition border ${
                      selected
                        ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)]'
                        : 'hover:bg-[var(--bg-hover)] border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {act.icon}
                      <div>
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          {act.label}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">{act.subtitle}</div>
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  </button>
                );
              })}
            </div>
          )}

          {totalSelectable === 0 && (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              &ldquo;{query}&rdquo; ile eşleşen plaka, garaj veya ekran bulunamadı.
            </div>
          )}
        </div>

        {/* Alt Kısayol Rehberi */}
        <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-t border-[var(--border-default)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span>
              <strong className="text-[var(--text-primary)] font-mono">↑↓</strong> Gezin
            </span>
            <span>
              <strong className="text-[var(--text-primary)] font-mono">Enter</strong> Analiz Kartını
              Aç
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <Command className="w-3 h-3" /> Hızlı Filo Arama
          </span>
        </div>
      </div>
    </div>
  );
}
