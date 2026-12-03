import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Bus,
  Command,
  Database,
  Eye,
  FileBarChart2,
  Flame,
  Gauge,
  LayoutDashboard,
  Scale,
  Search,
  X,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { FleetCommandVehicle, FuelType } from '../api/types';
import { useTimeFilter } from '../lib/TimeFilterContext';

export type PaletteNavTarget =
  'overview' | 'fleet' | 'anomaly' | 'forensics' | 'executive' | 'datacenter';

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  onSelectSection: (section: PaletteNavTarget, fuel?: FuelType) => void;
  onOpenVehicleDossier: (vehicleId: number) => void;
  onOpenVehicleAnomaly: (fuelType: FuelType, vehicleId: number) => void;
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
  onOpenVehicleAnomaly,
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
        subtitle: 'Yönetici KPI ve bütçe özeti',
        icon: <LayoutDashboard className="w-4 h-4 text-emerald-400" />,
        run: () => {
          onSelectSection('overview');
          onClose();
        },
      },
      {
        id: 'nav-fleet',
        label: 'Tüm Otobüsler & 360° Karneleri Aç',
        subtitle: 'Birleşik filo listesi ve kart ızgarası',
        icon: <Bus className="w-4 h-4 text-cyan-400" />,
        run: () => {
          onSelectSection('fleet');
          onClose();
        },
      },
      {
        id: 'nav-cng',
        label: 'CNG Anomali Çalışma Alanı',
        subtitle: 'Shewhart 3σ, EWMA, CUSUM & SHAP analizi',
        icon: <Gauge className="w-4 h-4 text-cyan-300" />,
        run: () => {
          onSelectSection('anomaly', 'CNG');
          onClose();
        },
      },
      {
        id: 'nav-diesel',
        label: 'Motorin Anomali Çalışma Alanı',
        subtitle: 'Poisson süre, gece 00-05 ve istasyon denetimi',
        icon: <Flame className="w-4 h-4 text-amber-400" />,
        run: () => {
          onSelectSection('anomaly', 'DIESEL');
          onClose();
        },
      },
      {
        id: 'nav-forensics',
        label: 'Adli Benford & İstasyon Isı Haritası',
        subtitle: 'Rakam doğallık barometresi ve 24 saat matrisi',
        icon: <Scale className="w-4 h-4 text-rose-400" />,
        run: () => {
          onSelectSection('forensics');
          onClose();
        },
      },
      {
        id: 'nav-executive',
        label: 'Yönetici Karar & Sürdürülebilirlik Raporu',
        subtitle: 'Atölye/pompa ayrımı, kronik araçlar, depo sınırı ve CO₂e karbon raporu',
        icon: <FileBarChart2 className="w-4 h-4 text-teal-400" />,
        run: () => {
          onSelectSection('executive');
          onClose();
        },
      },
      {
        id: 'nav-datacenter',
        label: 'Akıllı Excel / CSV Veri Aktarımı',
        subtitle: 'Çok sayfalı çalışma kitabı ve başlık sihirbazı',
        icon: <Database className="w-4 h-4 text-indigo-400" />,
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
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[10vh] px-4 animate-backdrop-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Hızlı Plaka ve Modül Arama Paleti"
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-[24px] liquid-popover overflow-hidden animate-scene-in"
      >
        {/* Arama Girişi */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-800">
          <Search className="w-4 h-4 text-emerald-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Plaka (ARC_...), garaj, hat kodu (HAT_001) veya ekran adı yazın..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
            data-testid="command-palette-input"
          />
          <kbd className="hidden sm:inline-block px-2 py-0.5 text-[10px] font-mono rounded bg-slate-800 text-slate-400 border border-slate-700">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Aramayı kapat"
            className="p-1 rounded-lg text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sonuç Listesi */}
        <div className="max-h-[62vh] overflow-y-auto p-3 space-y-4">
          {matchedVehicles.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">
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
                    className={`cursor-pointer rounded-xl px-3 py-2.5 flex items-center justify-between gap-3 transition ${
                      selected
                        ? 'bg-emerald-500/15 border border-emerald-500/35'
                        : 'hover:bg-slate-900/80 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isRec
                            ? 'bg-rose-500'
                            : bus.inspection_status === 'WATCHLIST'
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                        }`}
                      />
                      <span className="font-mono font-extrabold text-sm text-white">
                        {bus.plate_number}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          bus.fuel_type === 'CNG'
                            ? 'bg-cyan-500/15 text-cyan-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {bus.fuel_type === 'CNG' ? 'CNG' : 'Motorin'}
                      </span>
                      <span className="text-xs text-slate-400 truncate">
                        {bus.current_garage}
                        {bus.route_codes_csv ? ` · ${bus.route_codes_csv}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenVehicleDossier(bus.vehicle_id);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-emerald-500 hover:text-slate-950 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 transition"
                      >
                        <Eye className="w-3 h-3" /> 360° Karne
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenVehicleAnomaly(bus.fuel_type, bus.vehicle_id);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500 text-[11px] font-semibold text-indigo-200 hover:text-white inline-flex items-center gap-1 transition"
                      >
                        <Activity className="w-3 h-3" /> Anomali
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {matchedActions.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">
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
                    className={`w-full text-left rounded-xl px-3 py-2.5 flex items-center justify-between gap-3 transition ${
                      selected
                        ? 'bg-emerald-500/15 border border-emerald-500/35'
                        : 'hover:bg-slate-900/80 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {act.icon}
                      <div>
                        <div className="text-xs font-semibold text-white">{act.label}</div>
                        <div className="text-[11px] text-slate-400">{act.subtitle}</div>
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                  </button>
                );
              })}
            </div>
          )}

          {totalSelectable === 0 && (
            <div className="py-10 text-center text-xs text-slate-400">
              &ldquo;{query}&rdquo; ile eşleşen plaka, garaj veya ekran bulunamadı.
            </div>
          )}
        </div>

        {/* Alt Kısayol Rehberi */}
        <div className="px-4 py-2.5 bg-slate-950/90 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>
              <strong className="text-slate-300 font-mono">↑↓</strong> Gezin
            </span>
            <span>
              <strong className="text-slate-300 font-mono">Enter</strong> 360° Karne Aç
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <Command className="w-3 h-3" /> Hızlı Filo Komuta Arama
          </span>
        </div>
      </div>
    </div>
  );
}
