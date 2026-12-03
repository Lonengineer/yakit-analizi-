import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AnimatedNumber, ChartSkeleton, DossierSkeleton } from '../src/components/MotionPrimitives';
import { OverviewDashboard } from '../src/features/OverviewDashboard';
import type { OverviewKpi } from '../src/api/types';

describe('Paket 2 — Canlı Sayaçlar, İskelet Yükleyiciler ve Birim Fiyat Hesaplaması Testleri', () => {
  it('AnimatedNumber hedef sayıyı ve özel formatlayıcıyı doğru render eder', () => {
    render(
      <AnimatedNumber
        value={24393}
        durationMs={0}
        formatter={(v) => `${Math.round(v).toLocaleString('tr-TR')} ikmal`}
      />
    );

    const el = screen.getByTestId('animated-number');
    expect(el).toHaveAttribute('data-target', '24393');
    expect(el).toHaveTextContent('24.393 ikmal');
  });

  it('ChartSkeleton ve DossierSkeleton yer tutucuları erişilebilir şekilde sunar', () => {
    render(
      <div>
        <ChartSkeleton label="Test grafiği yükleniyor" />
        <DossierSkeleton />
      </div>
    );

    expect(screen.getAllByTestId('chart-skeleton')[0]).toHaveAttribute(
      'aria-label',
      'Test grafiği yükleniyor'
    );
    expect(screen.getByTestId('dossier-skeleton')).toBeInTheDocument();
  });

  it('OverviewDashboard KPI sayaçlarını ve hesaplama diyaloğundaki birim fiyat değişimini çalıştırır', () => {
    const sampleKpi: OverviewKpi = {
      total_vehicles: 139,
      cng_vehicles: 59,
      diesel_vehicles: 80,
      cng_transactions: 10856,
      diesel_transactions: 13537,
      avg_data_quality_score: 96.4,
      quarantined_total: 12,
      quarantined_rejected: 8,
      quarantined_isolated_warnings: 4,
      duplicate_plates_reconciled: 2,
      cng_anomalies_count: 140,
      diesel_anomalies_count: 60,
      critical_anomalies_count: 18,
      benford_suspect_count: 3,
      estimated_excess_cng_m3: 100,
      estimated_excess_diesel_liters: 200,
    };

    let cngP = 28.5;
    render(
      <OverviewDashboard
        overview={sampleKpi}
        cngPrice={cngP}
        dieselPrice={42.0}
        onCngPriceChange={(v) => {
          cngP = v;
        }}
        onDieselPriceChange={() => {}}
        onNavigateAnomaly={() => {}}
        onNavigateFleet={() => {}}
        onNavigateForensics={() => {}}
      />
    );

    const counters = screen.getAllByTestId('animated-number');
    expect(counters.length).toBeGreaterThanOrEqual(4);

    fireEvent.click(screen.getByTestId('open-cost-simulator-btn'));
    const cngInput = screen.getByLabelText(/CNG Birim Fiyatı/i);
    fireEvent.change(cngInput, { target: { value: '35' } });
    expect(cngP).toBe(35);
  });
});
