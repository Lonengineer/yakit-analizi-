import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { TimeRangeCapsule } from '../src/components/TimeRangeCapsule';
import { BenfordForensicsTab } from '../src/features/BenfordForensicsTab';
import { TimeFilterProvider, useTimeFilter } from '../src/lib/TimeFilterContext';
import { apiClient } from '../src/api/client';
import type { BenfordReport } from '../src/api/types';

function BoundsInitializer(): React.ReactElement | null {
  const { setDatasetBounds } = useTimeFilter();
  React.useEffect(() => {
    setDatasetBounds('2025-01-01', '2025-09-26');
  }, [setDatasetBounds]);
  return null;
}

describe('Küresel Tarih Aralığı Kapsülü ve 2. Basamak Benford Kalibrasyon Testleri', () => {
  it('Tüm Dönem, Son 7 Gün, Son 30 Gün ve Özel Tarih geçişlerini doğru tarih sınırlarıyla hesaplar', () => {
    render(
      <TimeFilterProvider>
        <BoundsInitializer />
        <TimeRangeCapsule defaultExpanded />
      </TimeFilterProvider>
    );

    const badge = screen.getByTestId('active-range-badge');
    expect(badge).toHaveTextContent('Tüm Dönem (01.01.2025 – 26.09.2025)');

    fireEvent.click(screen.getByTestId('time-preset-7D'));
    expect(badge).toHaveTextContent('Son 7 Gün (20.09.2025 – 26.09.2025)');

    fireEvent.click(screen.getByTestId('time-preset-30D'));
    expect(badge).toHaveTextContent('Son 30 Gün (28.08.2025 – 26.09.2025)');

    fireEvent.click(screen.getByTestId('time-preset-CUSTOM'));
    const startInput = screen.getByTestId('custom-start-date');
    const endInput = screen.getByTestId('custom-end-date');
    fireEvent.change(startInput, { target: { value: '2025-03-01' } });
    fireEvent.change(endInput, { target: { value: '2025-03-15' } });
    expect(badge).toHaveTextContent('01.03.2025 – 15.03.2025');
  });

  it('Kapasite kısıtlı 2. Basamak Benford (0..9) raporunu doğru başlık ve Detaylı İncele tablosuyla gösterir', async () => {
    const secondDigitReports: BenfordReport[] = [
      {
        id: 1,
        fuel_type: 'DIESEL',
        scope_type: 'FLEET',
        scope_name: 'Tüm Motorin Filosu',
        sample_size: 13456,
        observed_freq: {
          '0': 0.121,
          '1': 0.112,
          '2': 0.108,
          '3': 0.104,
          '4': 0.099,
          '5': 0.097,
          '6': 0.093,
          '7': 0.091,
          '8': 0.088,
          '9': 0.087,
        },
        expected_freq: {
          '0': 0.11968,
          '1': 0.11389,
          '2': 0.10882,
          '3': 0.10433,
          '4': 0.10031,
          '5': 0.09668,
          '6': 0.09337,
          '7': 0.09035,
          '8': 0.08757,
          '9': 0.085,
        },
        observed_counts: {
          '0': 1628,
          '1': 1507,
          '2': 1453,
          '3': 1399,
          '4': 1332,
          '5': 1305,
          '6': 1251,
          '7': 1224,
          '8': 1184,
          '9': 1173,
        },
        chi2_stat: 6.42,
        p_value: 0.6972,
        mad_value: 0.0073,
        conformity_status: 'CLOSE_CONFORMITY',
        is_manipulated_suspect: false,
        report_tr: 'Tüm Motorin Filosu ikmal miktarları doğal Benford dağılımı ile uyumludur.',
      },
    ];

    vi.spyOn(apiClient, 'getBenfordReports').mockResolvedValueOnce(secondDigitReports);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <TimeFilterProvider>
          <BenfordForensicsTab />
        </TimeFilterProvider>
      </QueryClientProvider>
    );

    expect(
      await screen.findByText(/İkinci Anlamlı Rakam \(0\.\.9\) Doğallık Analizi/i)
    ).toBeInTheDocument();
    expect(screen.getByTestId('benford-status-badge-tr')).toHaveTextContent(
      'Tam Doğal Pompa Dağılımı'
    );

    fireEvent.click(screen.getByTestId('benford-detail-inspect-btn'));
    expect(screen.getByTestId('benford-digit-table')).toBeInTheDocument();
  });
});
