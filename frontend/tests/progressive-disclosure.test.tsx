import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { ShapInspectorCard } from '../src/components/ShapInspectorCard';
import { BenfordForensicsTab } from '../src/features/BenfordForensicsTab';
import { benfordConformityMetaTR, rulePlainDescriptionTR } from '../src/lib/formatters';
import type { AnomalyItem, BenfordReport } from '../src/api/types';
import { apiClient } from '../src/api/client';

describe('Paket 1 — Kademeli Detaylandırma (Sade Teşhis & Teknik Kanıt) Testleri', () => {
  it('SHAP Kartında çift yönlü Etki Terazisi, kural açıklaması ve açılır Teknik Kanıt çalışır', () => {
    const sample: AnomalyItem = {
      id: 101,
      engine_type: 'CNG',
      vehicle_id: 12,
      plate_number: 'ARC_20C30F',
      triggered_rules: ['SPC_3SIGMA_BREACH', 'CUSUM_PERSISTENT_SHIFT'],
      statistical_metric: 4.12,
      ml_risk_score: 0.88,
      severity: 'CRITICAL',
      shap_values: [
        {
          feature_key: 'consumption_m3_per_100km',
          feature_label_tr: '100 km Tüketim (m³)',
          feature_value: 59.4,
          shap_delta: 0.45,
        },
        {
          feature_key: 'delta_km',
          feature_label_tr: 'Alımlar Arası Mesafe (km)',
          feature_value: 280,
          shap_delta: -0.15,
        },
      ],
      explanation_tr: 'Baz tüketim üzerinde kalıcı 3σ sıçraması tespit edildi.',
      estimated_excess_fuel: 34.2,
      context: { consumption_m3_per_100km: 59.4, delta_km: 280 },
      detected_at: '2026-10-15T10:00:00Z',
    };

    render(<ShapInspectorCard anomaly={sample} unitLabel="m³" />);

    // 1. Sade terazi başlıkları ve yönlü yüzde etkileri görünmeli
    expect(screen.getByTestId('shap-diverging-balance')).toBeInTheDocument();
    expect(screen.getByText(/← Normalleştiren/i)).toBeInTheDocument();
    expect(screen.getByText(/Şüpheyi Artıran →/i)).toBeInTheDocument();
    expect(screen.getByText('%75 etki')).toBeInTheDocument();
    expect(screen.getByText('%25 etki')).toBeInTheDocument();

    // 2. Algoritma rozetine tıklayınca sade Türkçe açıklama açılmalı
    fireEvent.click(screen.getByText('Shewhart 3σ Sıçrama'));
    expect(screen.getByText(/Shewhart 3σ Sıçrama Nedir\?/i)).toBeInTheDocument();

    // 3. Teknik kanıt başlangıçta kapalı, tıklayınca açılmalı
    expect(screen.queryByTestId('shap-technical-proof')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(/Teknik & Matematiksel Kanıt Detayı/i));
    expect(screen.getByTestId('shap-technical-proof')).toBeInTheDocument();
    expect(screen.getByText('0.8800')).toBeInTheDocument();
  });

  it('Benford ekranında ham İngilizce kod yerine Türkçe Doğallık Barometresi ve açılır kanıt sunar', async () => {
    const fakeReports: BenfordReport[] = [
      {
        id: 1,
        fuel_type: 'DIESEL',
        scope_type: 'STATION',
        scope_name: 'Kuzey İstasyonu',
        sample_size: 320,
        observed_freq: { '1': 0.14, '2': 0.16, '7': 0.22, '8': 0.18 },
        expected_freq: { '1': 0.301, '2': 0.176, '7': 0.058, '8': 0.051 },
        observed_counts: { '1': 45, '2': 51, '7': 70, '8': 58 },
        chi2_stat: 48.62,
        p_value: 0.0001,
        mad_value: 0.0312,
        conformity_status: 'NONCONFORMITY_SUSPICIOUS',
        is_manipulated_suspect: true,
        report_tr: '7 ve 8 ile başlayan rakamlarda yapay yığılma saptandı.',
      },
    ];

    vi.spyOn(apiClient, 'getBenfordReports').mockResolvedValueOnce(fakeReports);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <BenfordForensicsTab />
      </QueryClientProvider>
    );

    const badge = await screen.findByTestId('benford-status-badge-tr');
    expect(badge).toHaveTextContent('Yüksek Müdahale / Yapay Rakam Şüphesi');
    expect(screen.queryByText('NONCONFORMITY_SUSPICIOUS')).not.toBeInTheDocument();
    expect(screen.getByTestId('benford-barometer')).toBeInTheDocument();

    // İstatistiksel kanıt başlangıçta kapalı, tıklanınca χ² ve MAD açılmalı
    expect(screen.queryByTestId('benford-math-proof')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(/İstatistiksel & Adli Kanıt Detayları/i));
    expect(screen.getByTestId('benford-math-proof')).toBeInTheDocument();
    expect(screen.getByText('48.62')).toBeInTheDocument();
  });

  it('Algoritma ve Benford yardımcı sözlükleri anlaşılır Türkçe metin üretir', () => {
    expect(rulePlainDescriptionTR('POISSON_RAPID_REFUEL')).toMatch(/kısa sürede/i);
    expect(benfordConformityMetaTR('CLOSE_CONFORMITY').level).toBe(1);
    expect(benfordConformityMetaTR('NONCONFORMITY_SUSPICIOUS').level).toBe(4);
  });
});
