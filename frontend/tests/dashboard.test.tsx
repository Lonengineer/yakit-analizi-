import { render, screen } from '@testing-library/react';
import type { ColumnDef } from '@tanstack/react-table';
import { describe, expect, it } from 'vitest';
import { VirtualDataTable } from '../src/components/VirtualDataTable';
import { ShapInspectorCard } from '../src/components/ShapInspectorCard';
import { CNG_DETECTORS, DIESEL_DETECTORS } from '../src/lib/formatters';
import type { AnomalyItem } from '../src/api/types';

interface RowSample {
  id: number;
  plate: string;
}

describe('Kurumsal Arayüz Bileşen ve Sanal Tablo Testleri', () => {
  it('5.000 satırlık veri verildiğinde DOM şişmeden yalnızca görünür pencereyi render eder', () => {
    const bigData: RowSample[] = Array.from({ length: 5000 }, (_, i) => ({
      id: i + 1,
      plate: `16 BL ${1000 + i}`,
    }));
    const cols: ColumnDef<RowSample, unknown>[] = [
      { accessorKey: 'id', header: 'Sıra' },
      { accessorKey: 'plate', header: 'Plaka' },
    ];

    render(<VirtualDataTable data={bigData} columns={cols} heightPx={320} rowHeightPx={44} />);

    expect(screen.getByText(/Görüntülenen Kayıt: 5\.000/i)).toBeInTheDocument();
    // 5.000 satırın tamamı DOM'a basılmamalı (virtualization kanıtı)
    const renderedRows = document.querySelectorAll('tbody tr');
    expect(renderedRows.length).toBeLessThan(60);
  });

  it('SHAP XAI kartında Türkçe denetim gerekçesini ve yönlü katkı değerlerini gösterir', () => {
    const sampleAnomaly: AnomalyItem = {
      id: 42,
      engine_type: 'DIESEL',
      vehicle_id: 7,
      plate_number: '34 MB 205',
      triggered_rules: ['NIGHT_OUT_OF_HOURS_REFUEL', 'POISSON_RAPID_REFUEL'],
      statistical_metric: 0.96,
      ml_risk_score: 0.91,
      severity: 'CRITICAL',
      shap_values: [
        {
          feature_key: 'is_night_refuel',
          feature_label_tr: 'Gece Mesai Dışı Dolum (00:00-05:00)',
          feature_value: 1,
          shap_delta: 0.42,
        },
        {
          feature_key: 'volume_liters',
          feature_label_tr: 'Alınan Motorin (Litre)',
          feature_value: 268,
          shap_delta: 0.31,
        },
      ],
      explanation_tr: 'Gece 03:15 mesai dışı şüpheli ikmal (268.0 L)',
      estimated_excess_fuel: 145.5,
      context: {},
      detected_at: '2026-10-01T03:15:00Z',
    };

    render(<ShapInspectorCard anomaly={sampleAnomaly} unitLabel="L" />);

    expect(screen.getByText('34 MB 205')).toBeInTheDocument();
    expect(screen.getByText('KRİTİK')).toBeInTheDocument();
    expect(screen.getByText(/Gece 03:15 mesai dışı şüpheli ikmal/i)).toBeInTheDocument();
    expect(screen.getByText('+0.420')).toBeInTheDocument();
  });

  it('CNG (6 katman) ve Motorin (5 katman) için algoritma konseyi meta tanımlarını eksiksiz içerir', () => {
    expect(CNG_DETECTORS).toHaveLength(6);
    expect(DIESEL_DETECTORS).toHaveLength(5);
    expect(CNG_DETECTORS.map((d) => d.key)).toContain('CUSUM_PERSISTENT_SHIFT');
    expect(CNG_DETECTORS.map((d) => d.key)).toContain('CHRONIC_PEER_OUTLIER');
    expect(DIESEL_DETECTORS.map((d) => d.key)).toContain('TANK_CAPACITY_OVERFILL');
    expect(DIESEL_DETECTORS.map((d) => d.key)).not.toContain('STATION_EXCESS_VOLUME');
    expect(DIESEL_DETECTORS.map((d) => d.key)).toContain('EWMA_FREQUENCY_DRIFT');
  });
});
