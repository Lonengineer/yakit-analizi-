import React, { useCallback, useEffect, useState } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertOctagon,
  Bus,
  Database,
  FileBarChart2,
  FlaskConical,
  LayoutDashboard,
  Lock,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Scale,
  Search,
  Settings2,
  Sun,
} from 'lucide-react';
import { apiClient } from './api/client';
import type { FuelType } from './api/types';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import {
  type ContextMenuCoords,
  LiquidContextMenu,
  SettingsPopover,
} from './components/QuickSettingsAndContextMenu';
import { StartupSplashOverlay } from './components/StartupSplashOverlay';
import { TimeRangeCapsule } from './components/TimeRangeCapsule';
import { ThemeProvider, useTheme } from './lib/ThemeContext';
import { TimeFilterProvider, useTimeFilter } from './lib/TimeFilterContext';
import { OverviewDashboard } from './features/OverviewDashboard';
import { FleetCommandView } from './features/FleetCommandView';
import { AnomalyWorkbenchView } from './features/AnomalyWorkbenchView';
import { ForensicsAndHeatmapView } from './features/ForensicsAndHeatmapView';
import { DataCenterView } from './features/DataCenterView';
import { ExecutiveReportView } from './features/ExecutiveReportView';

type NavSection = 'overview' | 'fleet' | 'anomaly' | 'forensics' | 'executive' | 'datacenter';

const SECTION_TITLES: Record<Exclude<NavSection, 'overview'>, string> = {
  fleet: 'Tüm Otobüsler',
  anomaly: 'Yakıt Anomali Tespiti',
  forensics: 'Adli Denetim ve İstasyon Analizi',
  executive: 'Yönetici Karar ve Sürdürülebilirlik Raporu',
  datacenter: 'Filo ve Veri Aktarımı',
};

function SidebarTooltip({
  enabled,
  label,
  children,
}: {
  enabled: boolean;
  label: string;
  children: React.ReactElement;
}): React.ReactElement {
  if (!enabled) return children;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={8}
          className="z-50 surface-popover px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
        >
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function AppShell(): React.ReactElement {
  const { theme, toggleTheme } = useTheme();
  const { timeWindow, setDatasetBounds, activeRangeLabelTR } = useTimeFilter();
  const [section, setSection] = useState<NavSection>('overview');
  const [workbenchFuel, setWorkbenchFuel] = useState<FuelType>('CNG');
  const [workbenchSeverityFilter, setWorkbenchSeverityFilter] = useState<string>('ALL');
  const [focusedAnomalyVehicleId, setFocusedAnomalyVehicleId] = useState<number | null>(null);
  const [focusedDossierVehicleId, setFocusedDossierVehicleId] = useState<number | null>(null);
  const [focusCounter, setFocusCounter] = useState<number>(0);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [contextCoords, setContextCoords] = useState<ContextMenuCoords | null>(null);
  const [cngUnitPrice, setCngUnitPrice] = useState<number>(28.5);
  const [dieselUnitPrice, setDieselUnitPrice] = useState<number>(42.0);

  const splashFreezeParam =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('splashFreeze')
      : null;
  const parsedFreezeMs =
    splashFreezeParam !== null && !Number.isNaN(Number(splashFreezeParam))
      ? Number(splashFreezeParam)
      : undefined;

  const [splashOpen, setSplashOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('splash') === '1' || params.has('splashFreeze')) return true;
    // Masaüstü uygulamasında açılış animasyonu zaten yerel splash.html penceresinde gösterilir
    if (window.desktopBridge?.isDesktop) return false;
    // Otomatik test koşucularında (Vitest / WebDriver) açıkça istenmedikçe testleri yavaşlatmaz
    if (import.meta.env.MODE === 'test' || navigator.webdriver) return false;
    try {
      return window.sessionStorage.getItem('konya_splash_seen') !== '1';
    } catch {
      return true;
    }
  });

  const handleFinishSplash = useCallback((): void => {
    setSplashOpen(false);
    try {
      window.sessionStorage.setItem('konya_splash_seen', '1');
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('fuel_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });

  const toggleSidebar = (): void => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('fuel_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    const closeOnOutside = (): void => setSettingsOpen(false);
    window.addEventListener('click', closeOnOutside);
    return () => window.removeEventListener('click', closeOnOutside);
  }, [settingsOpen]);

  const overviewQuery = useQuery({
    queryKey: ['overview', timeWindow.startDate ?? 'ALL', timeWindow.endDate ?? 'ALL'],
    queryFn: () => apiClient.getOverview(timeWindow),
  });

  const ov = overviewQuery.data;

  useEffect(() => {
    if (ov?.min_data_date || ov?.max_data_date) {
      setDatasetBounds(ov.min_data_date ?? null, ov.max_data_date ?? null);
    }
  }, [ov?.min_data_date, ov?.max_data_date, setDatasetBounds]);

  const totalAnoms = (ov?.cng_anomalies_count ?? 0) + (ov?.diesel_anomalies_count ?? 0);
  const isDesktopApp = typeof window !== 'undefined' && Boolean(window.desktopBridge?.isDesktop);
  const showTestStudio = !(typeof window !== 'undefined' && window.desktopBridge?.isStandalone);

  const handleOpenTestStudio = async (): Promise<void> => {
    if (window.desktopBridge?.openTestStudio) {
      await window.desktopBridge.openTestStudio();
    } else {
      window.open('http://127.0.0.1:8050', '_blank', 'noopener,noreferrer');
    }
  };

  const handleContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null;
    if (el?.closest('input, textarea, select, a')) return;
    const sel = window.getSelection();
    if (sel && sel.toString().trim().length > 0) return;
    e.preventDefault();
    setSettingsOpen(false);
    setContextCoords({ x: e.clientX, y: e.clientY });
  }, []);

  const navItems: {
    id: NavSection;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    {
      id: 'overview',
      label: 'Genel Bakış',
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: 'fleet',
      label: 'Tüm Otobüsler',
      icon: <Bus className="w-4 h-4" />,
      badge: (ov?.total_vehicles ?? 0) > 0 ? ov?.total_vehicles : undefined,
    },
    {
      id: 'anomaly',
      label: 'Yakıt Anomali Tespiti',
      icon: <Activity className="w-4 h-4" />,
      badge: totalAnoms > 0 ? totalAnoms : undefined,
    },
    {
      id: 'forensics',
      label: 'Adli Denetim & İstasyon',
      icon: <Scale className="w-4 h-4" />,
      badge: (ov?.benford_suspect_count ?? 0) > 0 ? ov?.benford_suspect_count : undefined,
    },
    {
      id: 'executive',
      label: 'Yönetici & Ek Analiz Raporu',
      icon: <FileBarChart2 className="w-4 h-4" />,
    },
    {
      id: 'datacenter',
      label: 'Filo & Veri Aktarımı',
      icon: <Database className="w-4 h-4" />,
    },
  ];

  return (
    <Tooltip.Provider delayDuration={150}>
      <div onContextMenu={handleContextMenu} className="min-h-screen app-canvas flex">
        {/* Masaüstü 240 px / Daraltılmış 64 px Sol Navigasyon Şeridi */}
        <aside
          data-testid="app-sidebar"
          data-collapsed={sidebarCollapsed ? 'true' : 'false'}
          className={`${
            sidebarCollapsed ? 'w-[64px]' : 'w-[240px]'
          } shrink-0 sticky top-0 h-screen app-sidebar-rail flex flex-col justify-between z-20 select-none transition-[width] duration-150`}
        >
          <div className={`${sidebarCollapsed ? 'p-2.5' : 'p-3.5'} space-y-3.5 overflow-y-auto`}>
            {/* Başlık ve Daraltma Kontrolü */}
            <div
              className={`flex items-center ${
                sidebarCollapsed ? 'flex-col gap-2' : 'justify-between gap-2'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[var(--accent-primary)] flex items-center justify-center shrink-0">
                  <Bus className="w-4 h-4 text-[var(--accent-primary-fg)] stroke-[2.2]" />
                </div>
                {!sidebarCollapsed && (
                  <div className="min-w-0">
                    <div className="text-xs font-bold tracking-tight text-[var(--text-primary)] truncate">
                      Filo Yakıt Analizi
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                      Belediye Filo Ekibi
                    </div>
                  </div>
                )}
              </div>

              <SidebarTooltip
                enabled={sidebarCollapsed}
                label={sidebarCollapsed ? 'Menüyü Genişlet' : 'Menüyü Daralt'}
              >
                <button
                  type="button"
                  onClick={toggleSidebar}
                  data-testid="sidebar-collapse-toggle"
                  aria-label={sidebarCollapsed ? 'Menüyü Genişlet' : 'Menüyü Daralt'}
                  className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition shrink-0"
                >
                  {sidebarCollapsed ? (
                    <PanelLeftOpen className="w-4 h-4" />
                  ) : (
                    <PanelLeftClose className="w-4 h-4" />
                  )}
                </button>
              </SidebarTooltip>
            </div>

            {/* Tekil Plaka / Hat Arama Tetikleyicisi (Ctrl + K) */}
            <SidebarTooltip enabled={sidebarCollapsed} label="Plaka veya Hat Ara (Ctrl+K)">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                data-testid="sidebar-command-trigger"
                aria-label="Plaka veya Hat Ara (Ctrl+K)"
                className={`w-full ${
                  sidebarCollapsed ? 'p-2 justify-center' : 'px-2.5 py-2 justify-between'
                } control-input hover:border-[var(--accent-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center text-xs transition`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Search className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">Plaka veya Hat Ara...</span>}
                </span>
                {!sidebarCollapsed && (
                  <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded surface-subtle text-[var(--text-muted)] shrink-0">
                    Ctrl+K
                  </kbd>
                )}
              </button>
            </SidebarTooltip>

            {/* Ana Navigasyon */}
            <nav className="space-y-1 pt-0.5" aria-label="Ana Menü">
              {navItems.map((item) => {
                const active = section === item.id;
                return (
                  <SidebarTooltip key={item.id} enabled={sidebarCollapsed} label={item.label}>
                    <button
                      type="button"
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => {
                        if (item.id === 'anomaly') {
                          setWorkbenchSeverityFilter('ALL');
                        }
                        setSection(item.id);
                      }}
                      className={`w-full text-left ${
                        sidebarCollapsed ? 'p-2.5 justify-center' : 'px-2.5 py-2 justify-between'
                      } flex items-center gap-2 ${
                        active ? 'nav-item nav-item-active liquid-nav-item-active' : 'nav-item'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={
                            active
                              ? 'text-[var(--accent-ink)] shrink-0'
                              : 'text-[var(--text-muted)] shrink-0'
                          }
                        >
                          {item.icon}
                        </span>
                        {!sidebarCollapsed && (
                          <span className="text-xs truncate nav-item-title">{item.label}</span>
                        )}
                      </span>
                      {!sidebarCollapsed && item.badge !== undefined && (
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded tabular-nums ${
                            item.id === 'anomaly'
                              ? 'badge-critical'
                              : 'surface-subtle text-[var(--text-secondary)]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  </SidebarTooltip>
                );
              })}
            </nav>
          </div>

          {/* Alt Araçlar: Düşük görsel ağırlıklı Test Stüdyosu + Tema / Ayarlar */}
          <SettingsPopover
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            onReplaySplash={() => setSplashOpen(true)}
          />

          <div className="p-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
            {showTestStudio && (
              <SidebarTooltip enabled={sidebarCollapsed} label="Test ve Tutarlılık Stüdyosu">
                <button
                  type="button"
                  onClick={() => void handleOpenTestStudio()}
                  aria-label="Test ve Tutarlılık Stüdyosu"
                  className={`w-full ${
                    sidebarCollapsed ? 'p-2 justify-center' : 'px-2.5 py-1.5 justify-start'
                  } rounded-md text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition flex items-center gap-2`}
                >
                  <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                  {!sidebarCollapsed && (
                    <span className="truncate">Test ve Tutarlılık Stüdyosu</span>
                  )}
                </button>
              </SidebarTooltip>
            )}

            <div
              className={`flex items-center ${
                sidebarCollapsed ? 'flex-col gap-1.5' : 'justify-between gap-1.5 px-1'
              } pt-0.5`}
            >
              {!sidebarCollapsed && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] truncate">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)] shrink-0" />
                  {isDesktopApp ? 'Masaüstü (.exe)' : 'Yerel Oturum'}
                  {isDesktopApp && <Lock className="w-3 h-3 text-[var(--accent-ink)] shrink-0" />}
                </span>
              )}

              <div className="flex items-center gap-1">
                <SidebarTooltip
                  enabled={sidebarCollapsed}
                  label={theme === 'light' ? 'Koyu Temaya Geç (Alt+T)' : 'Açık Temaya Geç (Alt+T)'}
                >
                  <button
                    type="button"
                    data-testid="sidebar-theme-toggle"
                    aria-label={theme === 'light' ? 'Koyu temaya geç' : 'Açık temaya geç'}
                    onClick={toggleTheme}
                    className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition"
                  >
                    {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                  </button>
                </SidebarTooltip>

                <SidebarTooltip enabled={sidebarCollapsed} label="Görünüm ve Tema Ayarları">
                  <button
                    type="button"
                    data-testid="sidebar-settings-trigger"
                    aria-label="Görünüm ve Tema Ayarları"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSettingsOpen((prev) => !prev);
                    }}
                    className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition"
                  >
                    <Settings2 className="w-4 h-4" />
                  </button>
                </SidebarTooltip>
              </div>
            </div>
          </div>
        </aside>

        {/* Ana Çalışma Alanı */}
        <main className="flex-1 min-w-0 px-5 lg:px-7 py-5 max-w-[1480px] mx-auto">
          {overviewQuery.isError && (
            <div
              role="alert"
              className="mb-5 rounded-[10px] badge-critical p-3.5 text-xs flex flex-wrap items-center justify-between gap-3"
            >
              <span className="inline-flex items-center gap-2">
                <AlertOctagon className="w-4 h-4 shrink-0" />
                Analitik servis verisi alınamadı ({String(overviewQuery.error)}).
              </span>
              <button
                type="button"
                onClick={() => void overviewQuery.refetch()}
                className="btn-secondary text-xs py-1 px-2.5"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Yeniden Dene
              </button>
            </div>
          )}

          {/* Alt modüllerde de tarih filtresi tek yerde (sayfa başlığı hizasında) erişilebilir kalır */}
          {section !== 'overview' && (
            <div className="mb-4 pb-3 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  Seçili dönem: {activeRangeLabelTR}
                </div>
              </div>
              <TimeRangeCapsule />
            </div>
          )}

          <div key={section} className="animate-scene-in">
            {section === 'overview' && (
              <OverviewDashboard
                overview={ov}
                isLoading={overviewQuery.isLoading}
                isError={overviewQuery.isError}
                onRetryOverview={() => void overviewQuery.refetch()}
                cngPrice={cngUnitPrice}
                dieselPrice={dieselUnitPrice}
                onCngPriceChange={setCngUnitPrice}
                onDieselPriceChange={setDieselUnitPrice}
                onInspectPriorityRecords={(preferredFuel) => {
                  const targetFuel =
                    preferredFuel ??
                    ((ov?.cng_anomalies_count ?? 0) >= (ov?.diesel_anomalies_count ?? 0)
                      ? 'CNG'
                      : 'DIESEL');
                  setWorkbenchFuel(targetFuel);
                  setFocusedAnomalyVehicleId(null);
                  setWorkbenchSeverityFilter(
                    (ov?.critical_anomalies_count ?? 0) > 0 ? 'CRITICAL' : 'ALL'
                  );
                  setFocusCounter((c) => c + 1);
                  setSection('anomaly');
                }}
                onNavigateAnomaly={(fuel, vehicleId) => {
                  setWorkbenchFuel(fuel);
                  setFocusedAnomalyVehicleId(vehicleId ?? null);
                  setWorkbenchSeverityFilter('ALL');
                  setFocusCounter((c) => c + 1);
                  setSection('anomaly');
                }}
                onOpenVehicleDossier={(vid) => {
                  setFocusedDossierVehicleId(vid);
                  setFocusCounter((c) => c + 1);
                  setSection('fleet');
                }}
                onNavigateFleet={() => {
                  setFocusedDossierVehicleId(null);
                  setSection('fleet');
                }}
                onNavigateForensics={() => setSection('forensics')}
                onNavigateExecutiveReport={() => setSection('executive')}
              />
            )}

            {section === 'fleet' && (
              <FleetCommandView
                initialDossierVehicleId={focusedDossierVehicleId}
                focusKey={focusCounter}
                onOpenAnomalyForFuel={(fuel, vehicleId) => {
                  setWorkbenchFuel(fuel);
                  setFocusedAnomalyVehicleId(vehicleId ?? null);
                  setWorkbenchSeverityFilter('ALL');
                  setFocusCounter((c) => c + 1);
                  setSection('anomaly');
                }}
                onOpenDataCenter={() => setSection('datacenter')}
              />
            )}

            {section === 'anomaly' && (
              <AnomalyWorkbenchView
                initialFuelType={workbenchFuel}
                initialVehicleId={focusedAnomalyVehicleId}
                initialSeverityFilter={workbenchSeverityFilter}
                focusKey={focusCounter}
              />
            )}

            {section === 'forensics' && (
              <ForensicsAndHeatmapView
                onNavigateDieselAnomalies={() => {
                  setWorkbenchFuel('DIESEL');
                  setFocusedAnomalyVehicleId(null);
                  setWorkbenchSeverityFilter('ALL');
                  setSection('anomaly');
                }}
              />
            )}

            {section === 'executive' && (
              <ExecutiveReportView
                overview={ov}
                cngPrice={cngUnitPrice}
                dieselPrice={dieselUnitPrice}
                onOpenVehicleDossier={(vid) => {
                  setFocusedDossierVehicleId(vid);
                  setFocusCounter((c) => c + 1);
                  setSection('fleet');
                }}
                onNavigateAnomaly={(fuel, vid) => {
                  setWorkbenchFuel(fuel);
                  setFocusedAnomalyVehicleId(vid ?? null);
                  setWorkbenchSeverityFilter('ALL');
                  setFocusCounter((c) => c + 1);
                  setSection('anomaly');
                }}
              />
            )}

            {section === 'datacenter' && <DataCenterView />}
          </div>
        </main>

        {/* Sağ Tık Hızlı İşlemler Menüsü */}
        <LiquidContextMenu
          coords={contextCoords}
          onClose={() => setContextCoords(null)}
          onOpenSearch={() => setPaletteOpen(true)}
          onOpenTestStudio={showTestStudio ? () => void handleOpenTestStudio() : undefined}
          onReplaySplash={() => setSplashOpen(true)}
        />

        {/* Konya Büyükşehir Belediyesi Otobüsü Açılış Sahnesi */}
        <StartupSplashOverlay
          open={splashOpen}
          onFinish={handleFinishSplash}
          freezeAtMs={parsedFreezeMs}
        />

        {/* Hızlı Plaka & Modül Arama Modalı */}
        <CommandPaletteModal
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          onSelectSection={(target, fuel) => {
            if (fuel) setWorkbenchFuel(fuel);
            setFocusedAnomalyVehicleId(null);
            setFocusedDossierVehicleId(null);
            setWorkbenchSeverityFilter('ALL');
            setSection(target);
          }}
          onOpenVehicleDossier={(vid) => {
            setFocusedDossierVehicleId(vid);
            setFocusCounter((c) => c + 1);
            setSection('fleet');
          }}
          onOpenVehicleAnomaly={(fuel, vid) => {
            setWorkbenchFuel(fuel);
            setFocusedAnomalyVehicleId(vid);
            setWorkbenchSeverityFilter('ALL');
            setFocusCounter((c) => c + 1);
            setSection('anomaly');
          }}
        />
      </div>
    </Tooltip.Provider>
  );
}

export { SECTION_TITLES };

export function App(): React.ReactElement {
  return (
    <ThemeProvider>
      <TimeFilterProvider>
        <AppShell />
      </TimeFilterProvider>
    </ThemeProvider>
  );
}
