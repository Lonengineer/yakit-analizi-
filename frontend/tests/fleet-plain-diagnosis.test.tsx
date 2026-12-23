import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../src/api/client';
import type {
  FleetCommandCenterResponse,
  FleetCommandVehicle,
  Vehicle360Dossier,
  VehicleSpcSeries,
} from '../src/api/types';
import { FleetCommandView } from '../src/features/FleetCommandView';
import { buildBusPlainReasonLineTR, getBusPlainTagsTR } from '../src/lib/formatters';
import { ThemeProvider } from '../src/lib/ThemeContext';
import { TimeFilterProvider } from '../src/lib/TimeFilterContext';

function renderWithProviders(ui: React.ReactElement): ReturnType<typeof render> {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TimeFilterProvider>{ui}</TimeFilterProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

const SAMPLE_RISKY_CNG: FleetCommandVehicle = {
  vehicle_id: 101,
  plate_number: '42 BLD 104',
  brand: 'Karsan',
  model: 'Atak',
  fuel_type: 'CNG',
  body_type: 'Midibus',
  manufacture_year: 2022,
  vehicle_age: 4,
  current_garage: 'YAZIR GARAJI',
  passenger_capacity: 58,
  data_quality_score: 98.5,
  tx_count: 44,
  total_fuel_volume: 4920.5,
  fuel_unit: 'm³',
  avg_primary_metric: 46.8,
  latest_odometer_km: 121105,
  last_refuel_label: '2026-11-30',
  stations_visited: 'YAZIR GARAJI',
  anomaly_count: 4,
  critical_count: 2,
  excess_fuel: 94.2,
  consensus_score_pct: 86,
  inspection_status: 'INSPECTION_RECOMMENDED',
  distinct_algorithms: ['SPC_3SIGMA_BREACH', 'CUSUM_PERSISTENT_SHIFT'],
  recommended_action_tr: 'Enjektör ve gaz sızdırmazlık kontrolü önerilir.',
  distinct_routes_count: 2,
  distinct_drivers_count: 4,
  trips_12d: 18,
  est_km_9m: 12500,
  est_passengers_9m: 41000,
  route_codes_csv: '41, 43',
  fuel_per_100km_operational: 46.8,
};

const SAMPLE_WATCHLIST_DIESEL: FleetCommandVehicle = {
  vehicle_id: 202,
  plate_number: '42 BLD 318',
  brand: 'Mercedes-Benz',
  model: 'Conecto G',
  fuel_type: 'DIESEL',
  body_type: 'Körüklü',
  manufacture_year: 2021,
  vehicle_age: 5,
  current_garage: 'MERAM GARAJI',
  passenger_capacity: 145,
  data_quality_score: 97.2,
  tx_count: 38,
  total_fuel_volume: 7980,
  fuel_unit: 'L',
  avg_primary_metric: 19.4,
  latest_odometer_km: null,
  last_refuel_label: '2026-11-29 14:20',
  stations_visited: 'MERAM GARAJI',
  anomaly_count: 1,
  critical_count: 0,
  excess_fuel: 18,
  consensus_score_pct: 32,
  inspection_status: 'WATCHLIST',
  distinct_algorithms: ['NIGHT_OUT_OF_HOURS_REFUEL'],
  recommended_action_tr: 'Önleyici İzleme: Süre veya saat farkı tekil düzeyde kaldı.',
  distinct_routes_count: 1,
  distinct_drivers_count: 3,
  trips_12d: 14,
  est_km_9m: 10200,
  est_passengers_9m: 38000,
  route_codes_csv: '12',
  fuel_per_100km_operational: null,
};

const SAMPLE_NORMAL_CNG: FleetCommandVehicle = {
  ...SAMPLE_RISKY_CNG,
  vehicle_id: 303,
  plate_number: '42 BLD 512',
  anomaly_count: 0,
  critical_count: 0,
  excess_fuel: 0,
  consensus_score_pct: 4,
  inspection_status: 'NORMAL',
  distinct_algorithms: [],
  recommended_action_tr: 'Tüm istatistiksel ve yapay zekâ kontrolleri normal sınırlar içinde.',
};

describe('Otobüs Risk Durumları Sade Anlatım ve Teşhis Testleri', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('formatters yardımcıları İnceleme Önerisi, Önleyici İzleme ve Normal Seyir için anlaşılır nedenler üretir', () => {
    expect(getBusPlainTagsTR(['SPC_3SIGMA_BREACH', 'POISSON_RAPID_REFUEL'], 2)).toEqual([
      'Ani Yüksek Tüketim',
      'Kısa Aralıkla Dolum',
    ]);

    const riskyLine = buildBusPlainReasonLineTR(SAMPLE_RISKY_CNG);
    expect(riskyLine).toContain('44 dolumun 4 tanesinde sapma');
    expect(riskyLine).toContain('+94 m³ fazla');
    expect(riskyLine).toContain('Ani Yüksek Tüketim');

    const watchLine = buildBusPlainReasonLineTR(SAMPLE_WATCHLIST_DIESEL);
    expect(watchLine).toContain('Acil değil');
    expect(watchLine).toContain('Gece Saatinde Dolum');

    expect(getBusPlainTagsTR(['TANK_CAPACITY_OVERFILL', 'CHRONIC_PEER_OUTLIER'], 2)).toEqual([
      'Depo Kapasitesi Aşımı',
      'Model Üstü Kronik Tüketim',
    ]);

    const normalLine = buildBusPlainReasonLineTR(SAMPLE_NORMAL_CNG);
    expect(normalLine).toContain('geçmişi ve filo ile uyumlu');
  });

  it('Nasıl belirleniyor rehberini açar, kartlarda nedenleri gösterir ve detay çekmecesinde teknik katmanı isteğe bağlı açar', async () => {
    const cmdPayload: FleetCommandCenterResponse = {
      total_vehicles: 3,
      cng_vehicles: 2,
      diesel_vehicles: 1,
      inspection_recommended_count: 1,
      watchlist_count: 1,
      normal_count: 1,
      total_cng_volume_m3: 9500,
      total_diesel_volume_liters: 7980,
      total_est_passengers_9m: 120000,
      total_est_km_9m: 35000,
      garages: ['MERAM GARAJI', 'YAZIR GARAJI'],
      items: [SAMPLE_RISKY_CNG, SAMPLE_WATCHLIST_DIESEL, SAMPLE_NORMAL_CNG],
    };

    const dossierPayload: Vehicle360Dossier = {
      vehicle: SAMPLE_RISKY_CNG,
      inspection_reasons_tr: [
        'İncelenen 44 dolumun 4 tanesinde aracın olağan tüketim düzenini aşan toplam +94.2 m³ fazla yakıt sarfiyatı görüldü.',
      ],
      monthly_fuel: [{ month_label: '2026-11', volume: 910 }],
      routes: [],
      drivers: [],
      recent_refuels: [],
      extra_attributes: {},
    };

    const spcPayload: VehicleSpcSeries = {
      vehicle_id: 101,
      plate_number: '42 BLD 104',
      garage_name: 'YAZIR GARAJI',
      baseline_mean: 38.4,
      spc_warning_ucl: 44.0,
      spc_ucl: 48.0,
      cusum_ucl: 12.0,
      points: [
        {
          tx_id: 1,
          refuel_date: '2026-11-29',
          odometer_km: 120900,
          delta_km: 210,
          volume_m3: 81.2,
          consumption_m3_per_100km: 38.7,
          ewma_value: 38.5,
          cusum_value: 0.4,
          odometer_status: 'VALID',
        },
        {
          tx_id: 2,
          refuel_date: '2026-11-30',
          odometer_km: 121105,
          delta_km: 205,
          volume_m3: 120.1,
          consumption_m3_per_100km: 58.6,
          ewma_value: 44.5,
          cusum_value: 14.2,
          odometer_status: 'VALID',
          anomaly_id: 99,
          anomaly_severity: 'CRITICAL',
          triggered_rules: ['SPC_3SIGMA_BREACH'],
          point_callout_tr: 'Sınır Aşımı: Ani Tüketim',
          plain_reason_tr: 'Normal ortalamanın çok üzerinde gaz tüketildi.',
        },
      ],
    };

    vi.spyOn(apiClient, 'getFleetCommandCenter').mockResolvedValue(cmdPayload);
    vi.spyOn(apiClient, 'getVehicle360Dossier').mockResolvedValue(dossierPayload);
    vi.spyOn(apiClient, 'getCngSpcSeries').mockResolvedValue(spcPayload);

    renderWithProviders(<FleetCommandView onOpenDataCenter={vi.fn()} />);

    // Risk rehberini aç
    const guideBtn = await screen.findByTestId('risk-guide-toggle');
    fireEvent.click(guideBtn);
    const guidePanel = await screen.findByTestId('risk-guide-panel');
    expect(guidePanel.textContent).toContain('İnceleme Önerisi');
    expect(guidePanel.textContent).toContain('Önleyici İzleme');
    expect(guidePanel.textContent).toContain('Normal Seyir');
    expect(guidePanel.textContent).toContain('Otobüsler Neye Göre Riskli Sayılır?');
    expect(guidePanel.textContent).toContain('Şeffaflık Notu');

    // Kartlar görünümüne geç ve her kartta sade neden etiketini gör
    fireEvent.click(screen.getByTestId('fleet-layout-grid'));
    const cardRisky = await screen.findByTestId('fleet-card-101');
    expect(cardRisky.textContent).toContain('Ani Yüksek Tüketim');
    expect(cardRisky.textContent).toContain('44 dolumun 4 tanesinde sapma');

    const cardWatch = screen.getByTestId('fleet-card-202');
    expect(cardWatch.textContent).toContain('Gece Saatinde Dolum');
    expect(cardWatch.textContent).toContain('Acil değil');

    // İncele ile çekmeceyi aç -> en üstte sade özet görünür, teknik kartlar varsayılan kapalıdır
    fireEvent.click(screen.getByTestId('fleet-inspect-btn-101'));
    const plainVerdict = await screen.findByTestId('dossier-plain-verdict');
    expect(plainVerdict.textContent).toContain('Neden İnceleme Öneriliyor?');
    expect(plainVerdict.textContent).toContain('Önerilen İlk Adım:');

    const techToggle = screen.getByTestId('dossier-tech-details-toggle');
    expect(techToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(techToggle);
    expect(techToggle).toHaveAttribute('aria-expanded', 'true');
  });
});
