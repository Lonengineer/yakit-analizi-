import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShapInspectorCard } from '../src/components/ShapInspectorCard';
import { OverviewDashboard } from '../src/features/OverviewDashboard';
import type { AnomalyItem, OverviewKpi } from '../src/api/types';

describe('Detaylı İncele Kartları ve Tahmini Tutar Hesaplama Diyaloğu Testleri', () => {
  it('SHAP kartındaki Detaylı İncele butonu teknik ve matematiksel kanıt panelini açıp kapatır', () => {
    const sampleAnomaly: AnomalyItem = {
      id: 77,
      engine_type: 'CNG',
      vehicle_id: 3,
      plate_number: 'ARC_3244ED',
      triggered_rules: ['SPC_3SIGMA_BREACH'],
      statistical_metric: 3.65,
      ml_risk_score: 0.84,
      severity: 'HIGH',
      shap_values: [
        {
          feature_key: 'consumption_m3_per_100km',
          feature_label_tr: 'Tüketim',
          feature_value: 52.1,
          shap_delta: 0.33,
        },
      ],
      explanation_tr: 'Anormal tüketim saptandı.',
      estimated_excess_fuel: 22.0,
      context: { delta_km: 210 },
      detected_at: '2026-10-12T10:00:00Z',
    };

    render(<ShapInspectorCard anomaly={sampleAnomaly} unitLabel="m³" />);

    expect(screen.queryByTestId('shap-technical-proof')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('shap-detail-inspect-btn'));
    expect(screen.getByTestId('shap-technical-proof')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('shap-detail-inspect-btn'));
    expect(screen.queryByTestId('shap-technical-proof')).not.toBeInTheDocument();
  });

  it('Genel Bakış başlığı, kapsam açıklaması ve Tahmini Tutar Hesaplama diyaloğu doğru çalışır', () => {
    const kpi: OverviewKpi = {
      total_vehicles: 139,
      cng_vehicles: 59,
      diesel_vehicles: 80,
      cng_transactions: 10856,
      diesel_transactions: 13537,
      avg_data_quality_score: 97.2,
      quarantined_total: 10,
      quarantined_rejected: 5,
      quarantined_isolated_warnings: 5,
      duplicate_plates_reconciled: 0,
      cng_anomalies_count: 50,
      diesel_anomalies_count: 50,
      critical_anomalies_count: 10,
      benford_suspect_count: 2,
      estimated_excess_cng_m3: 100,
      estimated_excess_diesel_liters: 100,
    };

    const onCng = vi.fn();
    const onDiesel = vi.fn();

    render(
      <OverviewDashboard
        overview={kpi}
        cngPrice={30}
        dieselPrice={30}
        onCngPriceChange={onCng}
        onDieselPriceChange={onDiesel}
        onNavigateAnomaly={() => {}}
        onNavigateFleet={() => {}}
        onNavigateForensics={() => {}}
      />
    );

    expect(screen.getByRole('heading', { name: 'Filo Yakıt Analizi' })).toBeInTheDocument();
    expect(screen.queryByText(/Kurumsal Karar Destek Platformu/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('overview-priority-cta')).toHaveTextContent(
      'Öncelikli kayıtları incele'
    );

    expect(screen.queryByTestId('overview-diagnostics-panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('overview-detail-inspect-btn'));
    expect(screen.getByTestId('overview-diagnostics-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('open-cost-simulator-btn'));
    const splitBar = screen.getByTestId('budget-split-bar');
    expect(splitBar).toHaveTextContent('CNG Payı: %50');
    expect(splitBar).toHaveTextContent('Motorin Payı: %50');

    const dieselSlider = screen.getByLabelText('Motorin Fiyat Kaydırıcı');
    fireEvent.change(dieselSlider, { target: { value: '50' } });
    expect(onDiesel).toHaveBeenCalledWith(50);

    fireEvent.click(screen.getByText('Varsayılan Fiyatlar'));
    expect(onCng).toHaveBeenCalledWith(28.5);
    expect(onDiesel).toHaveBeenCalledWith(42.0);
  });
});
