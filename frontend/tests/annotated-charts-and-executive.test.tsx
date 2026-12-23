import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { apiClient } from '../src/api/client';
import type {
  AnomalyItem,
  DieselTimelinePoint,
  ExecutiveIntelligenceResponse,
  OverviewKpi,
  SpcPoint,
} from '../src/api/types';
import { AnnotatedCngChart, AnnotatedDieselChart } from '../src/components/AnnotatedCharts';
import { ExecutiveReportView } from '../src/features/ExecutiveReportView';
import { buildPlainAnomalyDiagnosticTR, getAlgorithmTranslatorTR } from '../src/lib/formatters';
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

describe('Sade Teşhis Motoru ve Algoritma Tercümanı (Jargonsuz Katman 1 & Katman 2)', () => {
  it('CNG anomalisini istatistik terimi kullanmadan somut karşılaştırma ve saha aksiyonuna çevirir', () => {
    const cngItem: AnomalyItem = {
      id: 901,
      engine_type: 'CNG',
      vehicle_id: 101,
      plate_number: '42 BLD 104',
      triggered_rules: ['SPC_3SIGMA_BREACH', 'EWMA_CREEPING_DRIFT'],
      consensus_count: 2,
      statistical_metric: 4.12,
      ml_risk_score: 0.92,
      severity: 'CRITICAL',
      shap_values: [],
      explanation_tr: '3σ kontrol sınırını aşan tüketim.',
      estimated_excess_fuel: 38.5,
      context: {
        consumption_m3_per_100km: 58.6,
        baseline_mean: 38.4,
        spc_ucl: 48.0,
      },
      detected_at: '2026-11-30T18:00:00Z',
    };

    const diag = buildPlainAnomalyDiagnosticTR(cngItem);
    expect(diag.whatHappenedTR).toContain('Tek Seferde Aşırı Yakıt Tüketimi');
    expect(diag.whyRiskyPlainTR).toContain('38,4 m³');
    expect(diag.whyRiskyPlainTR).toContain('58,6 m³');
    expect(diag.whyRiskyPlainTR).toContain('+%53');
    expect(diag.firstActionTR).toContain('sızdırmazlık');

    // Katman-1 özet metinlerinde ham algoritma kısaltmaları geçmemeli
    const forbiddenJargon = /SPC|EWMA|CUSUM|Shewhart|3σ|Poisson|Isolation Forest/i;
    expect(diag.whatHappenedTR).not.toMatch(forbiddenJargon);
    expect(diag.whyRiskyPlainTR).not.toMatch(forbiddenJargon);
  });

  it('Motorin kısa süreli dolum anomalisini sade saha diline çevirir', () => {
    const dieselItem: AnomalyItem = {
      id: 902,
      engine_type: 'DIESEL',
      vehicle_id: 202,
      plate_number: '42 BLD 318',
      triggered_rules: ['POISSON_RAPID_REFUEL', 'STATION_EXCESS_VOLUME'],
      consensus_count: 2,
      statistical_metric: 0.94,
      ml_risk_score: 0.88,
      severity: 'HIGH',
      shap_values: [],
      explanation_tr: 'Poisson süre modeline göre kısa sürede dolum.',
      estimated_excess_fuel: 52.0,
      context: {
        volume_liters: 268.0,
        delta_hours: 3.4,
        station_median_liters: 195.0,
      },
      detected_at: '2026-11-29T22:40:00Z',
    };

    const diag = buildPlainAnomalyDiagnosticTR(dieselItem);
    expect(diag.whatHappenedTR).toContain('Depo Bitmeden Kısa Sürede Tekrar Dolum');
    expect(diag.chartBadgeTR).toContain('3,4 sa');
    expect(diag.whyRiskyPlainTR).toContain('3,4 saat sonra tekrar 268 L motorin alındı');
    expect(diag.whyRiskyPlainTR).not.toMatch(/Poisson/i);
  });

  it('tüm 9 denetim kuralı için grafik okuma rehberi ve sade risk açıklaması üretir', () => {
    const rules = [
      'SPC_3SIGMA_BREACH',
      'EWMA_CREEPING_DRIFT',
      'CUSUM_PERSISTENT_SHIFT',
      'ROBUST_MAD_OUTLIER',
      'POISSON_RAPID_REFUEL',
      'NIGHT_OUT_OF_HOURS_REFUEL',
      'EWMA_FREQUENCY_DRIFT',
      'STATION_EXCESS_VOLUME',
      'ISOLATION_FOREST_OUTLIER',
    ];
    for (const rule of rules) {
      const info = getAlgorithmTranslatorTR(rule);
      expect(info.everydayTitleTR.length).toBeGreaterThan(8);
      expect(info.chartHowToReadTR.length).toBeGreaterThan(15);
      expect(info.plainWhyRiskyTR.length).toBeGreaterThan(15);
    }
  });
});

describe('Açıklamalı Grafik Bileşenleri (AnnotatedCngChart & AnnotatedDieselChart)', () => {
  it('CNG sınır aşımında okuma şeridi ve grafik altı senkronize açıklama kutusunu gösterir', () => {
    const cngPoints: SpcPoint[] = [
      {
        tx_id: 1,
        refuel_date: '2026-11-25',
        odometer_km: 100250,
        delta_km: 250,
        volume_m3: 96,
        consumption_m3_per_100km: 38.4,
        ewma_value: 38.4,
        cusum_value: 0.2,
        odometer_status: 'VALID',
      },
      {
        tx_id: 2,
        refuel_date: '2026-11-30',
        odometer_km: 100500,
        delta_km: 250,
        volume_m3: 146.5,
        consumption_m3_per_100km: 58.6,
        ewma_value: 45.2,
        cusum_value: 5.4,
        odometer_status: 'VALID',
        anomaly_severity: 'CRITICAL',
        triggered_rules: ['SPC_3SIGMA_BREACH'],
        point_callout_tr: 'Sınır Aşımı: Ani Tüketim (+%53)',
      },
    ];

    renderWithProviders(
      <AnnotatedCngChart
        points={cngPoints}
        baselineMean={38.4}
        spcUcl={48.0}
        cusumUcl={4.5}
        mode="consumption"
      />
    );

    expect(screen.getByTestId('chart-reading-guide')).toBeInTheDocument();
    const synced = screen.getByTestId('chart-synced-explanation');
    expect(synced).toHaveClass('badge-critical');
    expect(synced).toHaveTextContent('Sınır Aşımı: Ani Tüketim (+%53)');
    expect(synced).toHaveTextContent('Grafikte Nasıl Yakalandı?');
  });

  it('gündüz saatindeki kısa süreli (<6 saat) motorin dolumunu da kritik risk olarak işaretler', () => {
    const dieselPoints: DieselTimelinePoint[] = [
      {
        tx_id: 10,
        refuel_timestamp: '2026-11-28T10:30:00',
        short_label: '28.11 10:30',
        station_name: 'MERKEZ İSTASYON',
        volume_liters: 195,
        delta_hours: 24.0,
        ewma_liters: 195,
        hour_of_day: 10,
        is_night_refuel: false,
      },
      {
        tx_id: 11,
        refuel_timestamp: '2026-11-28T13:42:00',
        short_label: '28.11 13:42',
        station_name: 'MERKEZ İSTASYON',
        volume_liters: 215,
        delta_hours: 3.2,
        ewma_liters: 205,
        hour_of_day: 13,
        is_night_refuel: false, // Gündüz olsa dahi 3.2 saat <= 6 saat olduğu için yakalanmalı!
      },
    ];

    renderWithProviders(
      <AnnotatedDieselChart
        points={dieselPoints}
        medianLiters={195}
        minSafeIntervalHours={6}
        mode="interval"
      />
    );

    expect(screen.getByTestId('chart-reading-guide')).toHaveTextContent(
      '6 saatin altı = Kısa Süreli Erken Dolum'
    );
    const synced = screen.getByTestId('chart-synced-explanation');
    expect(synced).toHaveClass('badge-critical');
    expect(synced).toHaveTextContent('Kısa Süreli Alım (3,2 sa)');
    expect(synced).toHaveTextContent('3,2 saat sonra tekrar 215,0 L motorin alındı');
  });

  it('grafik yakınlaştırma (+ / sıfırla) ve geniş pencerede büyütme kontrollerini çalıştırır', () => {
    const cngPoints: SpcPoint[] = Array.from({ length: 12 }, (_, idx) => ({
      tx_id: idx + 1,
      refuel_date: `2026-11-${String(idx + 1).padStart(2, '0')}`,
      odometer_km: 100000 + idx * 250,
      delta_km: 250,
      volume_m3: idx === 10 ? 150 : 95,
      consumption_m3_per_100km: idx === 10 ? 60.0 : 38.0,
      ewma_value: 39.0,
      cusum_value: idx === 10 ? 5.2 : 0.4,
      odometer_status: 'VALID',
      anomaly_severity: idx === 10 ? 'CRITICAL' : undefined,
      triggered_rules: idx === 10 ? ['SPC_3SIGMA_BREACH'] : [],
    }));

    renderWithProviders(
      <AnnotatedCngChart
        points={cngPoints}
        baselineMean={38.0}
        spcUcl={48.0}
        cusumUcl={4.5}
        mode="consumption"
      />
    );

    expect(screen.getByTestId('chart-zoom-toolbar')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chart-zoom-in-btn'));
    expect(screen.getByTestId('chart-zoom-toolbar')).toHaveTextContent('Gösterilen:');
    expect(screen.getByTestId('chart-zoom-reset-btn')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chart-zoom-reset-btn'));
    expect(screen.queryByTestId('chart-zoom-reset-btn')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chart-expand-btn'));
    expect(screen.getByTestId('chart-expanded-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chart-expand-close-btn'));
    expect(screen.queryByTestId('chart-expanded-dialog')).not.toBeInTheDocument();
  });
});

describe('Yönetici Karar, İleri Analizler ve Sürdürülebilirlik Raporu (ExecutiveReportView)', () => {
  const sampleOverview: OverviewKpi = {
    total_vehicles: 139,
    cng_vehicles: 59,
    diesel_vehicles: 80,
    cng_transactions: 820,
    diesel_transactions: 1020,
    avg_data_quality_score: 98.4,
    quarantined_total: 6,
    quarantined_rejected: 2,
    quarantined_isolated_warnings: 4,
    duplicate_plates_reconciled: 1,
    cng_anomalies_count: 8,
    diesel_anomalies_count: 6,
    critical_anomalies_count: 4,
    benford_suspect_count: 1,
    estimated_excess_cng_m3: 312.4,
    estimated_excess_diesel_liters: 445.0,
    min_data_date: '2026-03-01',
    max_data_date: '2026-11-30',
  };

  it('karbon (CO₂e), atölye/pompa ayrımı, kronik emsal ve yolcu verisi yokken dürüst yedek durumu gösterir', async () => {
    const mockExec: ExecutiveIntelligenceResponse = {
      telemetry_coverage: 'FUEL_ONLY',
      seasonal_adjustment_available: false,
      carbon_impact: {
        cng_co2e_kg: 631.05,
        diesel_co2e_kg: 1144.01,
        total_co2e_kg: 1775.06,
        total_co2e_tons: 1.78,
        cng_factor_kg_per_m3: 2.02,
        diesel_factor_kg_per_l: 2.5708,
      },
      passenger_efficiency: {
        passenger_data_available: false,
        vehicles_with_passenger_data: 0,
        total_estimated_passengers: 0,
        cng_m3_per_1000_passengers: null,
        diesel_liters_per_1000_passengers: null,
        note_tr:
          'Bu veri kümesinde yolcu biniş tablosu bulunmadığından yolcu başına metrik hesaplanmadı.',
      },
      chronic_peer_outliers: [
        {
          vehicle_id: 101,
          plate_number: '42 BLD 104',
          fuel_type: 'CNG',
          cohort_label: 'Karsan · Standart',
          garage_name: 'YAZIR GARAJI',
          tx_count: 44,
          vehicle_median_metric: 47.6,
          cohort_median_metric: 39.2,
          metric_unit: 'm³/100 km',
          excess_pct_over_peers: 21.4,
          shrunk_robust_z: 3.1,
          estimated_excess_volume: 94.2,
          volume_unit: 'm³',
          has_self_spc_anomaly: false,
          plain_summary_tr:
            'Kendi grafiğinde düz görünse de aynı model emsallerinden sürekli +%21 fazla gaz yakıyor.',
        },
      ],
      tank_envelope_findings: [
        {
          tx_id: 77,
          vehicle_id: 202,
          plate_number: '42 BLD 318',
          fuel_type: 'DIESEL',
          timestamp_label: '29.11.2026 22:40',
          location_name: 'GÖDENE TESİSLERİ',
          finding_kind: 'RAPID_CUMULATIVE_OVERFILL',
          observed_volume: 420,
          reference_envelope: 350,
          volume_unit: 'L',
          delta_minutes: 28,
          plain_summary_tr: '28 dakika içinde peş peşe 2 fişle toplam 420 L motorin çekildi.',
        },
      ],
      seasonal_waves: [],
      action_attributions: [
        {
          vehicle_id: 101,
          plate_number: '42 BLD 104',
          fuel_type: 'CNG',
          garage_name: 'YAZIR GARAJI',
          attribution_category: 'MECHANICAL_CANDIDATE',
          attribution_label_tr: 'Atölye Mekanik Bakım Adayı',
          confidence_note_tr: 'Kalıcı sarfiyat kayması',
          primary_evidence_tr: 'Enjektör/regülatör veya sızdırmazlık kontrolü önerilir.',
          recommended_unit_tr: 'Bakım ve Onarım Atölyesi',
          estimated_excess_fuel: 94.2,
          fuel_unit: 'm³',
        },
        {
          vehicle_id: 202,
          plate_number: '42 BLD 318',
          fuel_type: 'DIESEL',
          garage_name: 'MERAM GARAJI',
          attribution_category: 'PUMP_DISPATCH_AUDIT',
          attribution_label_tr: 'Pompa & Görev Emri Denetimi',
          confidence_note_tr: 'Kısa süreli yüksek hacim',
          primary_evidence_tr: 'Çift fiş veya vardiya emri puantajdan doğrulanmalı.',
          recommended_unit_tr: 'Hareket Amirliği ve İstasyon Denetim Birimi',
          estimated_excess_fuel: 112.0,
          fuel_unit: 'L',
        },
      ],
    };

    const spy = vi.spyOn(apiClient, 'getExecutiveIntelligence').mockResolvedValueOnce(mockExec);

    renderWithProviders(
      <ExecutiveReportView
        overview={sampleOverview}
        cngPrice={24.5}
        dieselPrice={43.8}
        onOpenVehicleDossier={vi.fn()}
        onNavigateAnomaly={vi.fn()}
      />
    );

    expect(await screen.findByTestId('exec-carbon-card')).toHaveTextContent('1,78 ton CO₂e');
    expect(screen.getByTestId('exec-passenger-card')).toHaveTextContent('Yolcu Verisi Yok');
    expect(screen.getByTestId('exec-chronic-peers-card')).toHaveTextContent('+%21 emsal üstü');
    expect(screen.getByTestId('exec-tank-envelope-card')).toHaveTextContent(
      '60 dk İçi Çift Fiş Aşımı'
    );
    expect(screen.getByTestId('exec-seasonal-section')).toHaveTextContent(
      'tek bir zaman dilimini kapsıyor'
    );

    // Birim filtreleme kontrolü: Yalnızca Pompa & Vardiya seçildiğinde Atölye kartı gizlenmeli
    fireEvent.click(screen.getByRole('button', { name: /Pompa & Vardiya \(1\)/i }));
    expect(screen.getByTestId('exec-attribution-section')).toHaveTextContent('42 BLD 318');
    expect(screen.getByTestId('exec-attribution-section')).not.toHaveTextContent(
      'Atölye Mekanik Bakım Adayı'
    );

    spy.mockRestore();
  });
});
