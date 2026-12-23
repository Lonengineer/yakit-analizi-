import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { apiClient } from '../src/api/client';
import type { FleetCommandCenterResponse, OverviewKpi } from '../src/api/types';
import { AnomalyWorkbenchView } from '../src/features/AnomalyWorkbenchView';
import { FleetCommandView } from '../src/features/FleetCommandView';
import { buildCsvContent } from '../src/lib/exportUtils';
import { ThemeProvider } from '../src/lib/ThemeContext';
import { TimeFilterProvider } from '../src/lib/TimeFilterContext';

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

describe('Apple Liquid Glass, Gizli Tema Menüsü, Tekil Arama ve Detaylı İncele Testleri', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('Üst menü olmadan tekil arama sunar; sol alt ayarlar, Alt+T ve sağ tık menüsü ile tema değiştirir', () => {
    const kpi: OverviewKpi = {
      total_vehicles: 20,
      cng_vehicles: 10,
      diesel_vehicles: 10,
      cng_transactions: 500,
      diesel_transactions: 500,
      avg_data_quality_score: 98.5,
      quarantined_total: 4,
      quarantined_rejected: 2,
      quarantined_isolated_warnings: 2,
      duplicate_plates_reconciled: 1,
      cng_anomalies_count: 8,
      diesel_anomalies_count: 6,
      critical_anomalies_count: 3,
      benford_suspect_count: 1,
      estimated_excess_cng_m3: 120,
      estimated_excess_diesel_liters: 180,
    };
    vi.spyOn(apiClient, 'getOverview').mockResolvedValue(kpi);
    vi.spyOn(apiClient, 'getBenfordReports').mockResolvedValue([]);
    vi.spyOn(apiClient, 'getStationHeatmap').mockResolvedValue([]);
    vi.spyOn(apiClient, 'getWorkbenchSummary').mockResolvedValue({
      fuel_type: 'CNG',
      scope_mode: 'FLEET',
      selected_vehicle_count: 0,
      total_fleet_count: 20,
      total_transactions: 500,
      total_fuel_volume: 10000,
      anomaly_count: 8,
      inspection_recommended_vehicle_count: 1,
      watchlist_vehicle_count: 0,
      multi_model_consensus_count: 2,
      total_excess_fuel: 120,
      detector_counts: {},
      vehicle_rankings: [],
    });
    vi.spyOn(apiClient, 'getAnomalies').mockResolvedValue({
      items: [],
      total: 0,
      limit: 60,
      offset: 0,
      has_more: false,
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <App />
      </QueryClientProvider>
    );

    // 1. Üst menü ve eski Sade/Uzman modu kesinlikle bulunmamalı; hızlı arama ve tarih filtresi tek bir yerde olmalı
    expect(screen.queryByTestId('top-context-header')).not.toBeInTheDocument();
    expect(screen.queryByText(/Yönetici Özeti/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Uzman Kanıtı/i)).not.toBeInTheDocument();
    expect(screen.getAllByTestId('sidebar-command-trigger')).toHaveLength(1);
    expect(screen.getAllByTestId('global-time-filter-bar')).toHaveLength(1);

    // 2. Varsayılan açık modda Otobüsler sekmesine tıklanınca aktif sınıf uygulanır ve 3 ana sekme yer alır
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    const sidebarNav = within(screen.getByTestId('app-sidebar'));
    expect(sidebarNav.getByText('Genel Bakış')).toBeVisible();
    expect(sidebarNav.getByText('Otobüsler')).toBeVisible();
    expect(sidebarNav.getByText('Veri Merkezi ve Denetim')).toBeVisible();
    expect(sidebarNav.queryByText('Adli Denetim & İstasyon')).not.toBeInTheDocument();

    const fleetBtn = sidebarNav.getByText('Otobüsler').closest('button')!;
    fireEvent.click(fleetBtn);
    expect(fleetBtn.className).toContain('nav-item-active');
    expect(sidebarNav.getByText('Otobüsler')).toBeVisible();

    // 3. Sol alttaki gizli ayarlar butonu ile Koyu Cam temasına geçiş
    fireEvent.click(screen.getByTestId('sidebar-settings-trigger'));
    expect(screen.getByTestId('liquid-settings-popover')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('theme-dark-btn'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // 4. Alt + T kısayolu ile anında Açık Cam temasına dönüş
    fireEvent.keyDown(window, { key: 't', altKey: true });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // 5. Sağ tık Liquid Glass hızlı menüsü ile Koyu temaya geçiş
    const sidebar = screen.getByTestId('app-sidebar');
    fireEvent.contextMenu(sidebar, { clientX: 120, clientY: 160 });
    expect(screen.getByTestId('liquid-context-menu')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ctx-toggle-theme'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('FleetCommandView her otobüs satırında Detaylı İncele kapsülü ve CSV dışa aktarma sunar', async () => {
    const fleetResp: FleetCommandCenterResponse = {
      total_vehicles: 1,
      cng_vehicles: 1,
      diesel_vehicles: 0,
      inspection_recommended_count: 1,
      watchlist_count: 0,
      normal_count: 0,
      total_cng_volume_m3: 4500,
      total_diesel_volume_liters: 0,
      total_est_passengers_9m: 120000,
      total_est_km_9m: 38000,
      garages: ['MERKEZ GARAJ'],
      items: [
        {
          vehicle_id: 11,
          plate_number: 'ARC_9001',
          brand: 'Karsan',
          model: 'Atak',
          fuel_type: 'CNG',
          body_type: 'Standart',
          manufacture_year: 2022,
          vehicle_age: 4,
          current_garage: 'MERKEZ GARAJ',
          passenger_capacity: 85,
          data_quality_score: 97.4,
          tx_count: 64,
          total_fuel_volume: 4500,
          fuel_unit: 'm³',
          avg_primary_metric: 46.2,
          latest_odometer_km: 142500,
          last_refuel_label: '2026-10-10',
          stations_visited: 'MERKEZ CNG',
          anomaly_count: 5,
          critical_count: 2,
          excess_fuel: 85.4,
          consensus_score_pct: 78,
          inspection_status: 'INSPECTION_RECOMMENDED',
          distinct_algorithms: ['SPC_3SIGMA_BREACH', 'CUSUM_PERSISTENT_SHIFT'],
          recommended_action_tr: 'Enjektör ve regülatör basınç testi yapılmalı.',
          distinct_routes_count: 3,
          distinct_drivers_count: 5,
          trips_12d: 48,
          est_km_9m: 38000,
          est_passengers_9m: 120000,
          route_codes_csv: 'HAT_101',
          fuel_per_100km_operational: 46.2,
        },
      ],
    };

    vi.spyOn(apiClient, 'getFleetCommandCenter').mockResolvedValue(fleetResp);
    const qc = makeQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <TimeFilterProvider>
            <FleetCommandView onOpenAnomalyForFuel={() => {}} onOpenDataCenter={() => {}} />
          </TimeFilterProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('ARC_9001')).toBeInTheDocument();
    });

    expect(screen.getByTestId('fleet-inspect-btn-11')).toHaveTextContent('İncele');
    expect(screen.getByTestId('fleet-fuel-all')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-fuel-cng')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-fuel-diesel')).toBeInTheDocument();
    expect(screen.getByTestId('virtual-table-csv-export')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('fleet-layout-grid'));
    expect(screen.getByTestId('fleet-cards-grid')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-card-11')).toBeInTheDocument();
  });

  it('AnomalyWorkbenchView algoritma/uzlaşı çipleri ve otobüs bazlı Detaylı İncele akışını çalıştırır', async () => {
    vi.spyOn(apiClient, 'getWorkbenchSummary').mockResolvedValue({
      fuel_type: 'CNG',
      scope_mode: 'FLEET',
      selected_vehicle_count: 0,
      total_fleet_count: 10,
      total_transactions: 300,
      total_fuel_volume: 12000,
      anomaly_count: 12,
      inspection_recommended_vehicle_count: 1,
      watchlist_vehicle_count: 0,
      multi_model_consensus_count: 6,
      total_excess_fuel: 140,
      detector_counts: { SPC_3SIGMA_BREACH: 7 },
      vehicle_rankings: [
        {
          vehicle_id: 21,
          plate_number: 'ARC_7700',
          garage_name: 'MERKEZ',
          manufacture_year: 2021,
          tx_count: 50,
          primary_metric_value: 51.4,
          anomaly_count: 4,
          max_risk_score: 0.91,
          excess_fuel: 65,
          inspection_status: 'INSPECTION_RECOMMENDED',
          consensus_score_pct: 84,
          distinct_algorithms: ['SPC_3SIGMA_BREACH', 'EWMA_CREEPING_DRIFT'],
          recommended_action_tr: 'Regülatör kontrolü',
          inspection_reasons_tr: ['Son 14 günde 3σ aşımı saptandı.'],
        },
      ],
    });

    const getAnomsSpy = vi.spyOn(apiClient, 'getAnomalies').mockResolvedValue({
      items: [],
      total: 0,
      limit: 400,
      offset: 0,
      has_more: false,
    });

    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <TimeFilterProvider>
            <AnomalyWorkbenchView initialFuelType="CNG" />
          </TimeFilterProvider>
        </ThemeProvider>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('anomaly-bus-inspect-21')).toBeInTheDocument();
    });

    // Detaylı İncele öncesinde özet kartta teknik model adları veya iklim/klima varsayımları yer almaz
    expect(screen.getAllByText(/Ani Yüksek Tüketim/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Kademeli Tüketim Artışı/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/Doğal Neden Olabilir|klima|kalorifer/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Shewhart 3σ SPC')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('rule-chip-SPC_3SIGMA_BREACH'));
    fireEvent.click(screen.getByTestId('consensus-chip-2'));

    await waitFor(() => {
      expect(getAnomsSpy).toHaveBeenCalledWith(
        'CNG',
        expect.objectContaining({
          rule: 'SPC_3SIGMA_BREACH',
          minConsensus: 2,
        })
      );
    });

    // Otobüs kartındaki Detaylı İncele butonuna tıklanınca hem çevresel faktörler/veri notu hem Shewhart/EWMA teknik modelleri açılır
    fireEvent.click(screen.getByTestId('anomaly-bus-inspect-21'));
    expect(screen.getByTestId('environmental-caveats-card')).toBeInTheDocument();
    expect(screen.getByText('Shewhart 3σ SPC')).toBeInTheDocument();
    expect(screen.getByText('EWMA Trend Filtresi')).toBeInTheDocument();
  });

  it('CSV dışa aktarma yardımcısı UTF-8 BOM ve Türkçe karakterleri korur', () => {
    const csv = buildCsvContent(
      ['Plaka', 'Durum Açıklaması', 'Fazla Yakıt (m³)'],
      [['34 İST 101', 'Şüpheli; "3σ" aşımı', 42.5]]
    );

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Plaka;Durum Açıklaması;Fazla Yakıt (m³)');
    expect(csv).toContain('34 İST 101;"Şüpheli; ""3σ"" aşımı";42.5');
  });
});
