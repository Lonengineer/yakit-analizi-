import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  FleetComparisonTooltip,
  getBarFillByStatus,
  MicroMetricBar,
  SpcTimelineTooltip,
} from '../src/components/ChartTooltips';

describe('Paket 4 — Hikâye Anlatan Grafikler, Cam İpuçları ve Tablo Mikro Barları Testleri', () => {
  it('getBarFillByStatus aracın sağlık durumuna göre kırmızı, kehribar ve normal renk üretir', () => {
    expect(getBarFillByStatus('INSPECTION_RECOMMENDED', 'CNG')).toBe('#f43f5e');
    expect(getBarFillByStatus('WATCHLIST', 'DIESEL')).toBe('#f59e0b');
    expect(getBarFillByStatus('NORMAL', 'CNG')).toBe('#06b6d4');
    expect(getBarFillByStatus('NORMAL', 'DIESEL')).toBe('#10b981');
  });

  it('MicroMetricBar filo maksimumuna göre doğru yüzde genişlik hesaplar', () => {
    render(<MicroMetricBar value={75} max={100} tone="cyan" />);
    const fill = screen.getByTestId('micro-metric-fill');
    expect(fill).toHaveStyle({ width: '75%' });
  });

  it('FleetComparisonTooltip ve SpcTimelineTooltip zengin Türkçe bağlam kartlarını render eder', () => {
    render(
      <div>
        <FleetComparisonTooltip
          active={true}
          fuelType="CNG"
          payload={[
            {
              payload: {
                vehicle_id: 9,
                plate_number: 'ARC_554645',
                garage_name: 'YAZIR',
                manufacture_year: 2015,
                tx_count: 235,
                primary_metric_value: 56.4,
                anomaly_count: 5,
                max_risk_score: 0.92,
                excess_fuel: 148.2,
                inspection_status: 'INSPECTION_RECOMMENDED',
                consensus_score_pct: 89,
                distinct_algorithms: ['SPC_3SIGMA_BREACH', 'CUSUM_PERSISTENT_SHIFT'],
                recommended_action_tr: 'Kontrol',
                inspection_reasons_tr: [],
              },
            },
          ]}
        />
        <SpcTimelineTooltip
          active={true}
          fuelType="DIESEL"
          payload={[
            {
              payload: {
                short_label: '24.09 03:15',
                station_name: 'GÖDENE TESİSLERİ',
                volume_liters: 268.5,
                delta_hours: 4.2,
                is_night_refuel: true,
              },
            },
          ]}
        />
      </div>
    );

    const fleetTip = screen.getByTestId('fleet-glass-tooltip');
    expect(fleetTip).toHaveTextContent('ARC_554645');
    expect(fleetTip).toHaveTextContent('⚠️ İnceleme Önerisi');
    expect(fleetTip).toHaveTextContent('%89');

    const spcTip = screen.getByTestId('spc-glass-tooltip');
    expect(spcTip).toHaveTextContent('🌙 Gece Mesai Dışı');
    expect(spcTip).toHaveTextContent('GÖDENE TESİSLERİ');
    expect(spcTip).toHaveTextContent('4,2 saat');
  });
});
