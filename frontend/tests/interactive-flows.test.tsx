import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { CommandPaletteModal } from '../src/components/CommandPaletteModal';
import { ForensicsAndHeatmapView } from '../src/features/ForensicsAndHeatmapView';
import { apiClient } from '../src/api/client';
import type { FleetCommandCenterResponse, StationHourCell } from '../src/api/types';

describe('Paket 3 — Kesintisiz Etkileşimler, Isı Haritası ve Ctrl+K Arama Testleri', () => {
  it('Ctrl+K Komut Paleti otobüs plakalarını filtreler ve 360° Karne / Anomali geçişini tetikler', async () => {
    const fakeFleet: FleetCommandCenterResponse = {
      total_vehicles: 2,
      cng_vehicles: 1,
      diesel_vehicles: 1,
      inspection_recommended_count: 1,
      watchlist_count: 0,
      normal_count: 1,
      total_cng_volume_m3: 15000,
      total_diesel_volume_liters: 22000,
      total_est_passengers_9m: 120000,
      total_est_km_9m: 45000,
      garages: ['YAZIR', 'GRJ_01'],
      items: [
        {
          vehicle_id: 55,
          plate_number: 'ARC_20C30F',
          brand: 'MRK_03',
          model: 'MDL_03',
          fuel_type: 'CNG',
          body_type: 'Standart',
          manufacture_year: 2016,
          vehicle_age: 10,
          current_garage: 'YAZIR',
          passenger_capacity: 90,
          data_quality_score: 98.5,
          tx_count: 239,
          total_fuel_volume: 15000,
          fuel_unit: 'm³',
          avg_primary_metric: 44.2,
          latest_odometer_km: 826569,
          last_refuel_label: '2026-10-23',
          stations_visited: 'IST_07',
          anomaly_count: 4,
          critical_count: 1,
          excess_fuel: 120,
          consensus_score_pct: 82,
          inspection_status: 'INSPECTION_RECOMMENDED',
          distinct_algorithms: ['SPC_3SIGMA_BREACH', 'CUSUM_PERSISTENT_SHIFT'],
          recommended_action_tr: 'Mekanik kontrol',
          distinct_routes_count: 3,
          distinct_drivers_count: 6,
          trips_12d: 54,
          est_km_9m: 45000,
          est_passengers_9m: 120000,
          route_codes_csv: 'HAT_006, HAT_010',
          fuel_per_100km_operational: 33.3,
        },
      ],
    };

    vi.spyOn(apiClient, 'getFleetCommandCenter').mockResolvedValue(fakeFleet);

    const onDossier = vi.fn();
    const onAnomaly = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <CommandPaletteModal
          open={true}
          onClose={() => {}}
          onSelectSection={() => {}}
          onOpenVehicleDossier={onDossier}
          onOpenVehicleAnomaly={onAnomaly}
        />
      </QueryClientProvider>
    );

    const input = screen.getByTestId('command-palette-input');
    fireEvent.change(input, { target: { value: 'HAT_006' } });

    expect(await screen.findByText('ARC_20C30F')).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /Anomali/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'İncele' }));
    expect(onDossier).toHaveBeenCalledWith(55);
  });

  it('24 Saatlik İstasyon Isı Haritasında hücre tıklanınca gece vardiya uyarısı ve litre özeti açılır', async () => {
    const fakeCells: StationHourCell[] = [
      { station_name: 'GÖDENE TESİSLERİ', hour_of_day: 3, tx_count: 4, total_liters: 840 },
      { station_name: 'GÖDENE TESİSLERİ', hour_of_day: 14, tx_count: 12, total_liters: 2160 },
    ];
    vi.spyOn(apiClient, 'getStationHeatmap').mockResolvedValueOnce(fakeCells);
    vi.spyOn(apiClient, 'getBenfordReports').mockResolvedValueOnce([]);

    const onDieselNav = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <ForensicsAndHeatmapView onNavigateDieselAnomalies={onDieselNav} />
      </QueryClientProvider>
    );

    const nightCell = await screen.findByTestId('heatmap-cell-GÖDENE TESİSLERİ-3');
    expect(nightCell).toHaveTextContent('4');

    // Toplam Litre görünümüne geçişi test et
    fireEvent.click(screen.getByText('Toplam Litre'));
    expect(nightCell).toHaveTextContent('840');

    // Gece 03:00 hücresine tıklayınca detay şeridi açılmalı
    fireEvent.click(nightCell);
    const detail = screen.getByTestId('heatmap-selected-detail');
    expect(detail).toHaveTextContent('Gece Mesai Dışı Dolum Penceresi');
    expect(detail).toHaveTextContent('210,0 L'); // 840 / 4 ortalama

    fireEvent.click(screen.getByText(/Motorin Anomalilerinde İncele/i));
    expect(onDieselNav).toHaveBeenCalledTimes(1);
  });
});
