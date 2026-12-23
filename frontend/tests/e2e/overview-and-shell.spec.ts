import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { preview, type PreviewServer } from 'vite';

const FRONTEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface MockWindowFilter {
  startDate: string | null;
  endDate: string | null;
}

function parseWindow(urlStr: string): MockWindowFilter {
  const u = new URL(urlStr);
  return {
    startDate: u.searchParams.get('start_date'),
    endDate: u.searchParams.get('end_date'),
  };
}

function isEmptyCustomWindow(w: MockWindowFilter): boolean {
  return Boolean(w.startDate && w.startDate.startsWith('2024-'));
}

function isSevenDayWindow(w: MockWindowFilter): boolean {
  return w.startDate === '2026-11-24' && w.endDate === '2026-11-30';
}

async function registerMockApiRoutes(page: Page): Promise<void> {
  await page.route('**/api/v1/**', async (route) => {
    const reqUrl = route.request().url();
    const u = new URL(reqUrl);
    const pathname = u.pathname;
    const win = parseWindow(reqUrl);

    if (pathname.endsWith('/overview')) {
      if (isEmptyCustomWindow(win)) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            total_vehicles: 139,
            cng_vehicles: 59,
            diesel_vehicles: 80,
            cng_transactions: 0,
            diesel_transactions: 0,
            avg_data_quality_score: 98.4,
            quarantined_total: 6,
            quarantined_rejected: 2,
            quarantined_isolated_warnings: 4,
            duplicate_plates_reconciled: 1,
            cng_anomalies_count: 0,
            diesel_anomalies_count: 0,
            critical_anomalies_count: 0,
            benford_suspect_count: 0,
            estimated_excess_cng_m3: 0,
            estimated_excess_diesel_liters: 0,
            min_data_date: '2026-03-01',
            max_data_date: '2026-11-30',
          }),
        });
        return;
      }

      if (isSevenDayWindow(win)) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            total_vehicles: 139,
            cng_vehicles: 59,
            diesel_vehicles: 80,
            cng_transactions: 68,
            diesel_transactions: 80,
            avg_data_quality_score: 98.4,
            quarantined_total: 6,
            quarantined_rejected: 2,
            quarantined_isolated_warnings: 4,
            duplicate_plates_reconciled: 1,
            cng_anomalies_count: 1,
            diesel_anomalies_count: 1,
            critical_anomalies_count: 1,
            benford_suspect_count: 0,
            estimated_excess_cng_m3: 38.5,
            estimated_excess_diesel_liters: 52.0,
            min_data_date: '2026-03-01',
            max_data_date: '2026-11-30',
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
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
        }),
      });
      return;
    }

    if (pathname.includes('/workbench/CNG')) {
      const empty = isEmptyCustomWindow(win);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fuel_type: 'CNG',
          scope_mode: 'FLEET',
          selected_vehicle_count: 0,
          total_fleet_count: 59,
          total_transactions: empty ? 0 : isSevenDayWindow(win) ? 68 : 820,
          total_fuel_volume: empty ? 0 : isSevenDayWindow(win) ? 7420 : 88450,
          anomaly_count: empty ? 0 : isSevenDayWindow(win) ? 1 : 8,
          inspection_recommended_vehicle_count: empty ? 0 : 2,
          watchlist_vehicle_count: empty ? 0 : 3,
          multi_model_consensus_count: empty ? 0 : 4,
          total_excess_fuel: empty ? 0 : 312.4,
          detector_counts: { SPC_3SIGMA_BREACH: empty ? 0 : 5 },
          vehicle_rankings: empty
            ? []
            : [
                {
                  vehicle_id: 101,
                  plate_number: '42 BLD 104',
                  garage_name: 'YAZIR GARAJI',
                  manufacture_year: 2022,
                  tx_count: isSevenDayWindow(win) ? 6 : 44,
                  primary_metric_value: 46.8,
                  anomaly_count: isSevenDayWindow(win) ? 1 : 3,
                  max_risk_score: 0.93,
                  excess_fuel: 94.2,
                  inspection_status: 'INSPECTION_RECOMMENDED',
                  consensus_score_pct: 86,
                  distinct_algorithms: ['SPC_3SIGMA_BREACH', 'EWMA_CREEPING_DRIFT'],
                  recommended_action_tr: 'Hat eğimi ve regülatör basıncı kontrol edilmeli.',
                  inspection_reasons_tr: [
                    'Aracın kendi geçmiş ortalamasına göre yüksek tüketim sinyali oluştu.',
                  ],
                },
              ],
        }),
      });
      return;
    }

    if (pathname.includes('/workbench/DIESEL')) {
      const empty = isEmptyCustomWindow(win);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fuel_type: 'DIESEL',
          scope_mode: 'FLEET',
          selected_vehicle_count: 0,
          total_fleet_count: 80,
          total_transactions: empty ? 0 : isSevenDayWindow(win) ? 80 : 1020,
          total_fuel_volume: empty ? 0 : isSevenDayWindow(win) ? 14800 : 194200,
          anomaly_count: empty ? 0 : isSevenDayWindow(win) ? 1 : 6,
          inspection_recommended_vehicle_count: empty ? 0 : 1,
          watchlist_vehicle_count: empty ? 0 : 2,
          multi_model_consensus_count: empty ? 0 : 2,
          total_excess_fuel: empty ? 0 : 445.0,
          detector_counts: { POISSON_RAPID_REFUEL: empty ? 0 : 3 },
          vehicle_rankings: empty
            ? []
            : [
                {
                  vehicle_id: 202,
                  plate_number: '42 BLD 318',
                  garage_name: 'MERAM GARAJI',
                  manufacture_year: 2021,
                  tx_count: isSevenDayWindow(win) ? 5 : 38,
                  primary_metric_value: 19.4,
                  anomaly_count: isSevenDayWindow(win) ? 1 : 2,
                  max_risk_score: 0.89,
                  excess_fuel: 112.0,
                  inspection_status: 'INSPECTION_RECOMMENDED',
                  consensus_score_pct: 80,
                  distinct_algorithms: ['POISSON_RAPID_REFUEL', 'STATION_EXCESS_VOLUME'],
                  recommended_action_tr: 'Çift vardiya ve görev emri kontrol edilmeli.',
                  inspection_reasons_tr: ['Kısa aralıkla yüksek hacimli motorin dolumu görüldü.'],
                },
              ],
        }),
      });
      return;
    }

    if (pathname.includes('/cng/vehicles/101/spc-series')) {
      const empty = isEmptyCustomWindow(win);
      const pts = empty
        ? []
        : [
            {
              tx_id: 1,
              refuel_date: '2026-11-24',
              odometer_km: 120100,
              delta_km: 245,
              volume_m3: 94.0,
              consumption_m3_per_100km: 38.4,
              ewma_value: 38.4,
              cusum_value: 0.2,
              odometer_status: 'VALID',
            },
            {
              tx_id: 2,
              refuel_date: '2026-11-25',
              odometer_km: 120360,
              delta_km: 260,
              volume_m3: 101.2,
              consumption_m3_per_100km: 38.9,
              ewma_value: 38.6,
              cusum_value: 0.4,
              odometer_status: 'VALID',
            },
            {
              tx_id: 3,
              refuel_date: '2026-11-27',
              odometer_km: 120610,
              delta_km: 250,
              volume_m3: 98.5,
              consumption_m3_per_100km: 39.4,
              ewma_value: 38.9,
              cusum_value: 0.7,
              odometer_status: 'VALID',
            },
            {
              tx_id: 4,
              refuel_date: '2026-11-28',
              odometer_km: 120855,
              delta_km: 245,
              volume_m3: 112.7,
              consumption_m3_per_100km: 46.0,
              ewma_value: 41.0,
              cusum_value: 2.3,
              odometer_status: 'VALID',
            },
            {
              tx_id: 5,
              refuel_date: '2026-11-30',
              odometer_km: 121105,
              delta_km: 250,
              volume_m3: 146.5,
              consumption_m3_per_100km: 58.6,
              ewma_value: 46.3,
              cusum_value: 5.8,
              odometer_status: 'VALID',
              anomaly_id: 501,
              anomaly_severity: 'CRITICAL',
              triggered_rules: ['SPC_3SIGMA_BREACH', 'EWMA_CREEPING_DRIFT'],
              point_callout_tr: 'Sınır Aşımı: Ani Tüketim (+%53)',
              plain_reason_tr:
                'Bu otobüs normalde 100 km’de ortalama 38,4 m³ gaz yakarken bu işlemde 58,6 m³ yaktı (+%53 normalin üzerinde).',
            },
          ];

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          vehicle_id: 101,
          plate_number: '42 BLD 104',
          garage_name: 'YAZIR GARAJI',
          baseline_mean: 38.4,
          spc_warning_ucl: 44.8,
          spc_ucl: 48.0,
          cusum_ucl: 4.5,
          points: pts,
        }),
      });
      return;
    }

    if (pathname.includes('/diesel/vehicles/202/timeline-series')) {
      const empty = isEmptyCustomWindow(win);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          vehicle_id: 202,
          plate_number: '42 BLD 318',
          garage_name: 'MERAM GARAJI',
          median_liters: 195.0,
          median_interval_hours: 22.0,
          min_safe_interval_hours: 6.0,
          points: empty
            ? []
            : [
                {
                  tx_id: 11,
                  refuel_timestamp: '2026-11-25T18:20:00',
                  short_label: '25.11 18:20',
                  station_name: 'GÖDENE TESİSLERİ',
                  volume_liters: 192.0,
                  delta_hours: 23.5,
                  ewma_liters: 192.0,
                  hour_of_day: 18,
                  is_night_refuel: false,
                },
                {
                  tx_id: 12,
                  refuel_timestamp: '2026-11-27T19:10:00',
                  short_label: '27.11 19:10',
                  station_name: 'GÖDENE TESİSLERİ',
                  volume_liters: 204.0,
                  delta_hours: 24.8,
                  ewma_liters: 196.0,
                  hour_of_day: 19,
                  is_night_refuel: false,
                },
                {
                  tx_id: 13,
                  refuel_timestamp: '2026-11-29T22:40:00',
                  short_label: '29.11 22:40',
                  station_name: 'GÖDENE TESİSLERİ',
                  volume_liters: 268.0,
                  delta_hours: 3.4,
                  ewma_liters: 218.0,
                  hour_of_day: 22,
                  is_night_refuel: false,
                  anomaly_id: 601,
                  anomaly_severity: 'HIGH',
                  triggered_rules: ['POISSON_RAPID_REFUEL', 'STATION_EXCESS_VOLUME'],
                  point_callout_tr: 'Kısa Süreli Alım (3,4 sa)',
                  plain_reason_tr:
                    'Önceki dolumdan yalnızca 3,4 saat sonra tekrar 268 L motorin alındı.',
                },
              ],
        }),
      });
      return;
    }

    if (pathname.includes('/anomalies/CNG')) {
      const sevParam = u.searchParams.get('severity');
      const empty = isEmptyCustomWindow(win);
      const allCngItems = [
        {
          id: 501,
          engine_type: 'CNG',
          vehicle_id: 101,
          plate_number: '42 BLD 104',
          triggered_rules: ['SPC_3SIGMA_BREACH', 'EWMA_CREEPING_DRIFT'],
          consensus_count: 2,
          statistical_metric: 4.18,
          ml_risk_score: 0.93,
          severity: 'CRITICAL',
          shap_values: [
            {
              feature_key: 'consumption_m3_per_100km',
              feature_label_tr: '100 km Tüketim (m³)',
              feature_value: 58.6,
              shap_delta: 0.44,
            },
          ],
          explanation_tr:
            'Gidilen mesafeye göre ani yüksek tüketim (58,6 m³/100km; araç normal üst sınırı 48,0).',
          estimated_excess_fuel: 38.5,
          context: {
            refuel_date: '2026-11-30',
            volume_m3: 146.5,
            delta_km: 250,
            consumption_m3_per_100km: 58.6,
            baseline_mean: 38.4,
            spc_ucl: 48.0,
            station_name: 'YAZIR CNG İSTASYONU',
          },
          detected_at: '2026-11-30T19:00:00Z',
        },
        {
          id: 502,
          engine_type: 'CNG',
          vehicle_id: 105,
          plate_number: '42 BLD 219',
          triggered_rules: ['EWMA_CREEPING_DRIFT'],
          consensus_count: 1,
          statistical_metric: 2.75,
          ml_risk_score: 0.76,
          severity: 'HIGH',
          shap_values: [],
          explanation_tr: 'Son dolumlarda kademeli yükselen yakıt tüketimi saptandı.',
          estimated_excess_fuel: 19.2,
          context: {
            refuel_date: '2026-10-18',
            volume_m3: 118.0,
            delta_km: 240,
            consumption_m3_per_100km: 49.2,
            baseline_mean: 40.1,
            spc_ucl: 48.5,
            station_name: 'MERKEZ CNG',
          },
          detected_at: '2026-10-18T18:00:00Z',
        },
      ];

      let items = empty ? [] : isSevenDayWindow(win) ? [allCngItems[0]!] : allCngItems;

      if (sevParam) {
        items = items.filter((it) => it.severity === sevParam);
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items,
          total: items.length,
          limit: 60,
          offset: 0,
          has_more: false,
        }),
      });
      return;
    }

    if (pathname.includes('/anomalies/DIESEL')) {
      const sevParam = u.searchParams.get('severity');
      const empty = isEmptyCustomWindow(win);
      const allDieselItems = [
        {
          id: 601,
          engine_type: 'DIESEL',
          vehicle_id: 202,
          plate_number: '42 BLD 318',
          triggered_rules: ['POISSON_RAPID_REFUEL', 'STATION_EXCESS_VOLUME'],
          consensus_count: 2,
          statistical_metric: 0.94,
          ml_risk_score: 0.89,
          severity: 'HIGH',
          shap_values: [
            {
              feature_key: 'volume_liters',
              feature_label_tr: 'Alınan Motorin (L)',
              feature_value: 268.0,
              shap_delta: 0.37,
            },
          ],
          explanation_tr:
            'Önceki alımdan 3,4 saat sonra istasyon medyanının üzerinde 268,0 L dolum yapıldı.',
          estimated_excess_fuel: 52.0,
          context: {
            refuel_timestamp: '2026-11-29T22:40:00',
            station_name: 'GÖDENE TESİSLERİ',
            volume_liters: 268.0,
            delta_hours: 3.4,
            station_median_liters: 195.0,
          },
          detected_at: '2026-11-29T22:40:00Z',
        },
      ];

      let items = empty ? [] : allDieselItems;
      if (sevParam) {
        items = items.filter((it) => it.severity === sevParam);
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items,
          total: items.length,
          limit: 60,
          offset: 0,
          has_more: false,
        }),
      });
      return;
    }

    if (pathname.includes('/fleet/command-center')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total_vehicles: 2,
          cng_vehicles: 1,
          diesel_vehicles: 1,
          inspection_recommended_count: 1,
          watchlist_count: 0,
          normal_count: 1,
          total_cng_volume_m3: 88450,
          total_diesel_volume_liters: 194200,
          total_est_passengers_9m: 280000,
          total_est_km_9m: 96000,
          garages: ['YAZIR GARAJI', 'MERAM GARAJI'],
          items: [
            {
              vehicle_id: 101,
              plate_number: '42 BLD 104',
              brand: 'Karsan',
              model: 'Atak',
              fuel_type: 'CNG',
              body_type: 'Standart',
              manufacture_year: 2022,
              vehicle_age: 4,
              current_garage: 'YAZIR GARAJI',
              passenger_capacity: 85,
              data_quality_score: 98.5,
              tx_count: 44,
              total_fuel_volume: 4920.5,
              fuel_unit: 'm³',
              avg_primary_metric: 46.8,
              latest_odometer_km: 121105,
              last_refuel_label: '2026-11-30',
              stations_visited: 'YAZIR CNG',
              anomaly_count: 3,
              critical_count: 1,
              excess_fuel: 94.2,
              consensus_score_pct: 86,
              inspection_status: 'INSPECTION_RECOMMENDED',
              distinct_algorithms: ['SPC_3SIGMA_BREACH', 'EWMA_CREEPING_DRIFT'],
              recommended_action_tr: 'Kontrol önerilir',
              distinct_routes_count: 2,
              distinct_drivers_count: 4,
              trips_12d: 40,
              est_km_9m: 48000,
              est_passengers_9m: 140000,
              route_codes_csv: 'HAT_14',
              fuel_per_100km_operational: 46.8,
            },
            {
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
              data_quality_score: 97.9,
              tx_count: 38,
              total_fuel_volume: 7980.0,
              fuel_unit: 'L',
              avg_primary_metric: 19.4,
              latest_odometer_km: null,
              last_refuel_label: '2026-11-29',
              stations_visited: 'GÖDENE TESİSLERİ',
              anomaly_count: 2,
              critical_count: 0,
              excess_fuel: 112.0,
              consensus_score_pct: 12,
              inspection_status: 'NORMAL',
              distinct_algorithms: [],
              recommended_action_tr: 'Olağan seyir',
              distinct_routes_count: 3,
              distinct_drivers_count: 5,
              trips_12d: 44,
              est_km_9m: 48000,
              est_passengers_9m: 140000,
              route_codes_csv: 'HAT_52',
              fuel_per_100km_operational: 55.0,
            },
          ],
        }),
      });
      return;
    }

    if (pathname.includes('/executive-intelligence')) {
      const empty = isEmptyCustomWindow(win);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          telemetry_coverage: 'FULL_OPERATIONAL',
          seasonal_adjustment_available: !empty && !isSevenDayWindow(win),
          carbon_impact: {
            cng_co2e_kg: empty ? 0 : 631.05,
            diesel_co2e_kg: empty ? 0 : 1144.01,
            total_co2e_kg: empty ? 0 : 1775.06,
            total_co2e_tons: empty ? 0 : 1.78,
            cng_factor_kg_per_m3: 2.02,
            diesel_factor_kg_per_l: 2.5708,
          },
          passenger_efficiency: {
            passenger_data_available: true,
            vehicles_with_passenger_data: 2,
            total_estimated_passengers: 280000,
            cng_m3_per_1000_passengers: 35.1,
            diesel_liters_per_1000_passengers: 57.0,
            note_tr: 'Operasyonel yolcu biniş verisi üzerinden hesaplandı.',
          },
          chronic_peer_outliers: empty
            ? []
            : [
                {
                  vehicle_id: 101,
                  plate_number: '42 BLD 104',
                  fuel_type: 'CNG',
                  cohort_label: 'Karsan · Standart',
                  garage_name: 'YAZIR GARAJI',
                  tx_count: 44,
                  vehicle_median_metric: 46.8,
                  cohort_median_metric: 38.6,
                  metric_unit: 'm³/100 km',
                  excess_pct_over_peers: 21.2,
                  shrunk_robust_z: 3.12,
                  estimated_excess_volume: 94.2,
                  volume_unit: 'm³',
                  has_self_spc_anomaly: true,
                  plain_summary_tr:
                    'Aynı model/kasa emsal otobüslerden sürekli +%21 daha fazla yakıt tüketiyor.',
                },
              ],
          tank_envelope_findings: empty
            ? []
            : [
                {
                  tx_id: 13,
                  vehicle_id: 202,
                  plate_number: '42 BLD 318',
                  fuel_type: 'DIESEL',
                  timestamp_label: '29.11.2026 22:40',
                  location_name: 'GÖDENE TESİSLERİ',
                  finding_kind: 'RAPID_CUMULATIVE_OVERFILL',
                  observed_volume: 418.0,
                  reference_envelope: 350.0,
                  volume_unit: 'L',
                  delta_minutes: 34,
                  plain_summary_tr:
                    '34 dakika arayla peş peşe 2 fişte toplam 418 L dolum yapılarak tek depo üst zarfı (350 L) aşıldı.',
                },
              ],
          seasonal_waves:
            empty || isSevenDayWindow(win)
              ? []
              : [
                  {
                    period_label: '2026-06',
                    fuel_type: 'CNG',
                    active_vehicle_count: 58,
                    fleet_median_metric: 38.2,
                    baseline_fleet_metric: 38.5,
                    wave_pct: -0.8,
                    interpretation_tr: 'Mevsimsel ortak filo yükü normal aralıkta.',
                  },
                  {
                    period_label: '2026-08',
                    fuel_type: 'CNG',
                    active_vehicle_count: 59,
                    fleet_median_metric: 43.1,
                    baseline_fleet_metric: 38.5,
                    wave_pct: 11.9,
                    interpretation_tr:
                      'Yaz kliması kaynaklı şehir geneli ortak tüketim artışı (+%11,9).',
                  },
                ],
          action_attributions: empty
            ? []
            : [
                {
                  vehicle_id: 101,
                  plate_number: '42 BLD 104',
                  fuel_type: 'CNG',
                  garage_name: 'YAZIR GARAJI',
                  attribution_category: 'MECHANICAL_CANDIDATE',
                  attribution_label_tr: 'Atölye Mekanik Bakım Adayı',
                  confidence_note_tr: 'Yüksek güven (Kalıcı tüketim artışı)',
                  primary_evidence_tr:
                    'Mevsim etkisinden arındırıldıktan sonra da normalin üzerinde gaz tüketimi sürüyor.',
                  recommended_unit_tr: 'Bakım ve Onarım Atölyesi',
                  estimated_excess_fuel: 94.2,
                  fuel_unit: 'm³',
                  fleet_wave_pct: 3.5,
                  vehicle_net_excess_pct: 18.0,
                },
                {
                  vehicle_id: 202,
                  plate_number: '42 BLD 318',
                  fuel_type: 'DIESEL',
                  garage_name: 'MERAM GARAJI',
                  attribution_category: 'PUMP_DISPATCH_AUDIT',
                  attribution_label_tr: 'Pompa & Görev Emri Denetimi',
                  confidence_note_tr: 'Saha doğrulaması gerekli',
                  primary_evidence_tr:
                    '3,4 saat arayla yüksek litreli dolum saptandı; çift vardiya emri kontrol edilmeli.',
                  recommended_unit_tr: 'Hareket Amirliği ve İstasyon Denetim Birimi',
                  estimated_excess_fuel: 112.0,
                  fuel_unit: 'L',
                },
              ],
        }),
      });
      return;
    }

    if (pathname.includes('/forensics/benford')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 1,
            fuel_type: 'DIESEL',
            scope_type: 'STATION',
            scope_name: 'GÖDENE TESİSLERİ (Motorin)',
            sample_size: 420,
            observed_freq: {
              '1': 0.281,
              '2': 0.238,
              '3': 0.124,
              '4': 0.095,
              '5': 0.079,
              '6': 0.064,
              '7': 0.052,
              '8': 0.038,
              '9': 0.029,
            },
            expected_freq: {
              '1': 0.301,
              '2': 0.176,
              '3': 0.125,
              '4': 0.097,
              '5': 0.079,
              '6': 0.067,
              '7': 0.058,
              '8': 0.051,
              '9': 0.046,
            },
            observed_counts: {
              '1': 118,
              '2': 100,
              '3': 52,
              '4': 40,
              '5': 33,
              '6': 27,
              '7': 22,
              '8': 16,
              '9': 12,
            },
            chi2_stat: 19.4,
            p_value: 0.012,
            mad_value: 0.018,
            conformity_status: 'NONCONFORMITY_SUSPICIOUS',
            is_manipulated_suspect: true,
            report_tr:
              '2 rakamı ile başlayan dolum tutarlarında doğal sınır üstü yığılma saptandı.',
          },
        ]),
      });
      return;
    }

    if (pathname.includes('/diesel/station-heatmap')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { station_name: 'GÖDENE TESİSLERİ', hour_of_day: 3, tx_count: 2, total_liters: 440 },
          { station_name: 'GÖDENE TESİSLERİ', hour_of_day: 21, tx_count: 14, total_liters: 2780 },
        ]),
      });
      return;
    }

    if (pathname.includes('/fleet/vehicles/') && pathname.endsWith('/dossier')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          vehicle: {
            vehicle_id: 101,
            plate_number: '42 BLD 104',
            brand: 'Karsan',
            model: 'Atak',
            fuel_type: 'CNG',
            body_type: 'Standart',
            manufacture_year: 2022,
            vehicle_age: 4,
            current_garage: 'YAZIR GARAJI',
            passenger_capacity: 85,
            data_quality_score: 98.5,
            tx_count: 44,
            total_fuel_volume: 4920.5,
            fuel_unit: 'm³',
            avg_primary_metric: 46.8,
            latest_odometer_km: 121105,
            last_refuel_label: '2026-11-30',
            stations_visited: 'YAZIR CNG',
            anomaly_count: 3,
            critical_count: 1,
            excess_fuel: 94.2,
            consensus_score_pct: 86,
            inspection_status: 'INSPECTION_RECOMMENDED',
            distinct_algorithms: ['SPC_3SIGMA_BREACH', 'EWMA_CREEPING_DRIFT'],
            recommended_action_tr: 'Enjektör ve regülatör basınç kontrolü önerilir.',
            distinct_routes_count: 0,
            distinct_drivers_count: 0,
            trips_12d: 0,
            est_km_9m: 0,
            est_passengers_9m: 0,
            route_codes_csv: '',
            fuel_per_100km_operational: 46.8,
          },
          monthly_fuel: [
            { month_label: '2026-10', volume: 2380.0, tx_count: 21 },
            { month_label: '2026-11', volume: 2540.5, tx_count: 23 },
          ],
          routes: [],
          drivers: [],
          recent_refuels: [
            {
              tx_id: 1002,
              timestamp_label: '30.11.2026 08:15',
              location_name: 'YAZIR CNG',
              volume: 211.0,
              unit: 'm³',
              odometer_km: 121105,
              metric_label: '58,6 m³/100km',
            },
          ],
          inspection_reasons_tr: [
            'Son 100 km tüketimi 58,6 m³ seviyesine çıktı (normal ort. 38,4 m³).',
          ],
          extra_attributes: {},
        }),
      });
      return;
    }

    if (pathname.includes('/ingestion/workspace-files')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
      return;
    }

    if (
      pathname.includes('/vehicles') &&
      !pathname.includes('/spc-series') &&
      !pathname.includes('/timeline-series')
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              vehicle_id: 101,
              plate_number: '42 BLD 104',
              brand: 'Karsan',
              model: 'Atak',
              fuel_type: 'CNG',
              manufacture_year: 2022,
              current_garage: 'YAZIR GARAJI',
              data_quality_score: 98.5,
            },
            {
              vehicle_id: 202,
              plate_number: '42 BLD 318',
              brand: 'Mercedes-Benz',
              model: 'Conecto G',
              fuel_type: 'DIESEL',
              manufacture_year: 2021,
              current_garage: 'MERAM GARAJI',
              data_quality_score: 97.9,
            },
          ],
          total: 2,
          limit: 500,
          offset: 0,
          has_more: false,
        }),
      });
      return;
    }

    if (pathname.includes('/ingestion/batches')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 1,
            file_name: 'filo_yakit_2026.xlsx [CNG Kayıtları]',
            source_type: 'AUTO_WORKBOOK',
            status: 'COMPLETED',
            total_rows: 1846,
            valid_rows: 1840,
            quarantined_rows: 6,
            duplicate_rows_skipped: 0,
            duration_ms: 412.5,
            ingested_at: '2026-11-30T10:15:00Z',
          },
        ]),
      });
      return;
    }

    if (pathname.includes('/system/storage-info')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          storage_mode: 'SQLite (Yerel)',
          db_file_name: 'fuel_analytics.db',
          db_size_kb: 1840.5,
          wal_enabled: true,
          total_batches: 1,
          total_vehicles: 2,
          persistent_location_tr: 'Kullanıcı Uygulama Verisi (Otomatik Korunan Yerel Depolama)',
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], total: 0, limit: 50, offset: 0, has_more: false }),
    });
  });
}

test.describe('Filo Yakıt Analizi — Genel Bakış, Kabuk, Erişilebilirlik ve İki Tema E2E', () => {
  let previewServer: PreviewServer | null = null;

  test.beforeAll(async () => {
    previewServer = await preview({
      root: FRONTEND_ROOT,
      preview: {
        host: '127.0.0.1',
        port: 4173,
        strictPort: true,
      },
    });
  });

  test.afterAll(async () => {
    if (previewServer) {
      await new Promise<void>((resolve) => {
        previewServer!.httpServer.close(() => resolve());
      });
      previewServer = null;
    }
  });

  test('Tarih filtresi dönem verilerini günceller ve boş aralıkta sonuç bulunamadı durumunu gösterir', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerMockApiRoutes(page);
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Filo Yakıt Analizi' })).toBeVisible();
    await expect(page.getByTestId('overview-selected-period')).toContainText(
      'Tüm Dönem (01.03.2026 – 30.11.2026)'
    );
    await expect(page.getByTestId('kpi-refuels')).toContainText('1.840');
    await expect(page.getByTestId('kpi-anomalies')).toContainText('4 öncelikli');
    await expect(page.getByTestId('priority-record-item-501')).toBeVisible();
    await expect(page.getByTestId('priority-record-item-502')).toBeVisible();

    // Tarih kontrolü sayfada yalnızca tek bir yerde olmalı
    await expect(page.getByTestId('global-time-filter-bar')).toHaveCount(1);

    // Son 7 Gün filtresine geçiş
    await page.getByTestId('time-capsule-toggle').click();
    await page.getByTestId('time-preset-7D').click();

    await expect(page.getByTestId('overview-selected-period')).toContainText(
      'Son 7 Gün (24.11.2026 – 30.11.2026)'
    );
    await expect(page.getByTestId('kpi-refuels')).toContainText('148');
    await expect(page.getByTestId('kpi-anomalies')).toContainText('1 öncelikli');
    await expect(page.getByTestId('priority-record-item-501')).toBeVisible();
    await expect(page.getByTestId('priority-record-item-502')).toHaveCount(0);

    // Kayıt bulunmayan özel tarih aralığına geçiş -> Sıfır ve boş sonuç durumları ayrı görünmeli
    await page.getByTestId('time-capsule-toggle').click();
    await page.getByTestId('time-preset-CUSTOM').click();
    await page.getByTestId('custom-start-date').fill('2024-01-01');
    await page.getByTestId('custom-end-date').fill('2024-01-10');
    await page.getByTestId('time-custom-apply-btn').click();

    await expect(page.getByTestId('kpi-refuels')).toContainText('0');
    await expect(page.getByTestId('priority-records-empty')).toContainText(
      'Seçili dönemde saha incelemesi önerilen kayıt bulunmuyor.'
    );
    await page.getByTestId('trend-tab-CNG').click();
    await expect(page.getByTestId('trend-empty-cng')).toContainText(
      'Seçili dönemde CNG ikmal kaydı bulunmuyor.'
    );
  });

  test('Öncelikli kayıt detay paneli gözlenen değer ve dayanağı gösterir, Esc ile kapanınca odağı açan kontrole döndürür', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerMockApiRoutes(page);
    await page.goto('/');

    // Klavye Tab odak sırası ve görünür odak halkası kontrolü
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('sidebar-collapse-toggle')).toBeFocused();

    const outlineWidth = await page.evaluate(() => {
      const el = document.activeElement;
      return el ? window.getComputedStyle(el).outlineWidth : '0px';
    });
    expect(parseFloat(outlineWidth)).toBeGreaterThanOrEqual(2);

    // Öncelikli kaydı aç
    const recordTrigger = page.getByTestId('priority-record-item-501');
    await recordTrigger.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByTestId('priority-record-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('dialog-observed-value')).toContainText('58,6 m³/100 km');
    await expect(page.getByTestId('dialog-comparison-basis')).toContainText(
      'Araç ortalaması: 38,4 m³/100 km'
    );
    await expect(page.getByTestId('dialog-signal-reason')).toContainText(
      'Gidilen mesafeye göre ani yüksek tüketim'
    );

    // Esc tuşu ile kapat ve odağın açan kontrole döndüğünü doğrula
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(recordTrigger).toBeFocused();

    // Birincil aksiyon "Öncelikli kayıtları incele" gerçekten işaretli kayıtları açar
    await page.getByTestId('overview-priority-cta').click();
    await expect(page.getByText('42 BLD 104').first()).toBeVisible();
  });

  test('Açık ve koyu temada 1440×900, 1280×720 ve minimum 1100×700 pencerede yatay taşma oluşmaz ve WCAG AA kontrastı sağlanır', async ({
    page,
  }) => {
    await registerMockApiRoutes(page);
    const viewports = [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
      { width: 1100, height: 700 },
    ];

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // Yan menü masaüstü başlangıç genişliği ~230–250 px aralığında (240 px) olmalı
    const sidebarBox = await page.getByTestId('app-sidebar').boundingBox();
    expect(sidebarBox).not.toBeNull();
    expect(sidebarBox!.width).toBeGreaterThanOrEqual(230);
    expect(sidebarBox!.width).toBeLessThanOrEqual(250);

    // 1440×900 hedefinde İkmal eğilimi ve Öncelikli kayıtlar başlangıçta görünür olmalı
    const trendBox = await page.getByTestId('overview-refuel-trend-card').boundingBox();
    const prioBox = await page.getByTestId('overview-priority-records-card').boundingBox();
    const firstPrioItemBox = await page.getByTestId('priority-record-item-501').boundingBox();
    expect(trendBox!.y).toBeLessThan(360);
    expect(prioBox!.y).toBeLessThan(360);
    expect(firstPrioItemBox!.y + firstPrioItemBox!.height).toBeLessThan(900);

    // Motorin sekmesinde L/100 km türetilmemeli, yalnızca L gösterilmeli
    await page.getByTestId('trend-tab-DIESEL').click();
    await expect(page.getByTestId('overview-diesel-chart')).toBeVisible();
    await expect(page.getByTestId('overview-refuel-trend-card')).toContainText('Birim: Litre (L)');
    await page.getByTestId('trend-tab-CNG').click();

    const defaultArtifactDir =
      'C:/Users/musta/.gemini/antigravity/brain/4db176fd-8228-48bc-8e7d-2815926496fe';
    const screenshotDir =
      process.env.UI_SCREENSHOT_DIR ??
      (fs.existsSync(defaultArtifactDir) ? defaultArtifactDir : undefined);

    for (const theme of ['light', 'dark'] as const) {
      const currentTheme = await page.evaluate(() =>
        document.documentElement.getAttribute('data-theme')
      );
      if (currentTheme !== theme) {
        await page.getByTestId('sidebar-theme-toggle').click();
      }
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // WCAG 2.2 AA Kontrast Doğrulaması (Metin >= 4.5:1, Anlamlı sınır/kontrol >= 3.0:1)
      const contrastResults = await page.evaluate(() => {
        function parseRgb(color: string): [number, number, number] {
          const m = color.match(/(\d+(\.\d+)?)/g);
          if (!m || m.length < 3) return [0, 0, 0];
          return [Number(m[0]), Number(m[1]), Number(m[2])];
        }
        function relLum([r, g, b]: [number, number, number]): number {
          const conv = (v: number): number => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * conv(r) + 0.7152 * conv(g) + 0.0722 * conv(b);
        }
        function ratio(c1: string, c2: string): number {
          const l1 = relLum(parseRgb(c1));
          const l2 = relLum(parseRgb(c2));
          const hi = Math.max(l1, l2);
          const lo = Math.min(l1, l2);
          return (hi + 0.05) / (lo + 0.05);
        }

        const card = document.querySelector('[data-testid="kpi-refuels"]')!;
        const cardBg = getComputedStyle(card).backgroundColor;
        const h1Color = getComputedStyle(document.querySelector('h1')!).color;
        const canvasBg = getComputedStyle(document.body).backgroundColor;
        const mutedEl = card.querySelectorAll('div')[2]!;
        const mutedColor = getComputedStyle(mutedEl).color;

        const cta = document.querySelector('[data-testid="overview-priority-cta"]')!;
        const ctaStyle = getComputedStyle(cta);

        const secBtn = document.querySelector('[data-testid="overview-all-buses-btn"]')!;
        const secBorder = getComputedStyle(secBtn).borderTopColor;

        const sidebarEl = document.querySelector('[data-testid="app-sidebar"]')!;
        const sidebarBg = getComputedStyle(sidebarEl).backgroundColor;
        const sidebarTitle = sidebarEl.querySelector('.nav-item-title')!;
        const sidebarTextColor = getComputedStyle(sidebarTitle).color;

        return {
          headingOnCanvas: ratio(h1Color, canvasBg),
          mutedOnCard: ratio(mutedColor, cardBg),
          ctaTextOnBg: ratio(ctaStyle.color, ctaStyle.backgroundColor),
          controlBorderOnCanvas: ratio(secBorder, canvasBg),
          sidebarTextOnBg: ratio(sidebarTextColor, sidebarBg),
        };
      });

      expect(contrastResults.headingOnCanvas).toBeGreaterThanOrEqual(4.5);
      expect(contrastResults.mutedOnCard).toBeGreaterThanOrEqual(4.5);
      expect(contrastResults.ctaTextOnBg).toBeGreaterThanOrEqual(4.5);
      expect(contrastResults.controlBorderOnCanvas).toBeGreaterThanOrEqual(3.0);
      expect(contrastResults.sidebarTextOnBg).toBeGreaterThanOrEqual(4.5);

      for (const vp of viewports) {
        await page.setViewportSize(vp);
        const hasOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth
        );
        expect(hasOverflow).toBe(false);

        if (screenshotDir && vp.width === 1440 && vp.height === 900) {
          await page.evaluate(() => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
          });
          await page.screenshot({
            path: `${screenshotDir}/overview-${theme}-1440x900.png`,
            fullPage: false,
            animations: 'disabled',
          });
        }
      }
    }

    // Daraltılmış yan menüde erişilebilir adlar ve Radix Tooltip kontrolü + Otobüsler tablosunda sağa hizalama
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.getByTestId('sidebar-collapse-toggle').click();
    await expect(page.getByTestId('app-sidebar')).toHaveAttribute('data-collapsed', 'true');

    const fleetNavBtn = page.getByTestId('app-sidebar').getByRole('button', { name: 'Otobüsler' });
    await fleetNavBtn.hover();
    await expect(page.getByRole('tooltip', { name: 'Otobüsler' })).toBeVisible();

    await fleetNavBtn.click();
    await expect(page.getByRole('heading', { name: 'Otobüsler' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: /Toplam İkmal/ })).toBeVisible();
    const fleetOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(fleetOverflow).toBe(false);

    // Tablodaki sayısal sütun başlığının sağa hizalandığını doğrula
    const volumeHeaderAlign = await page.evaluate(() => {
      const ths = Array.from(document.querySelectorAll('th'));
      const volTh = ths.find((el) => el.textContent?.includes('Toplam İkmal'));
      return volTh ? getComputedStyle(volTh).textAlign : '';
    });
    expect(volumeHeaderAlign).toBe('right');
  });

  test('Hibrit 3 sekmeli arayüz: Genel Bakış (iklim/klima metni yok), Otobüsler (Tümü/CNG/Motorin, Liste/Kartlar, İncele) ve Veri Merkezi', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerMockApiRoutes(page);
    await page.goto('/');

    // 1) Sol menüde tam 3 modüler başlık görünür; doğal/klima metinleri bulunmaz
    const sidebar = page.getByTestId('app-sidebar');
    await expect(sidebar.getByRole('button', { name: 'Genel Bakış' })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: 'Otobüsler' })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: 'Veri Merkezi ve Denetim' })).toBeVisible();

    await expect(page.getByTestId('chart-reading-guide')).toContainText('Normal Aralık:');
    await expect(page.getByTestId('chart-synced-explanation')).toContainText(
      'Sınır Aşımı: Ani Tüketim (+%53)'
    );

    const prio501Text = await page.getByTestId('priority-record-item-501').innerText();
    expect(prio501Text).toContain('38,4 m³');
    expect(prio501Text).toContain('58,6 m³');
    expect(prio501Text).not.toMatch(/SPC|EWMA|CUSUM|Shewhart/i);

    const overviewText = await page.locator('main').innerText();
    expect(overviewText).not.toMatch(/Doğal Neden Olabilir|klima|kalorifer/i);

    await expect(page.getByTestId('overview-print-pdf-btn')).toBeVisible();

    const defaultArtifactDir =
      'C:/Users/musta/.gemini/antigravity/brain/4db176fd-8228-48bc-8e7d-2815926496fe';
    const screenshotDir =
      process.env.UI_SCREENSHOT_DIR ??
      (fs.existsSync(defaultArtifactDir) ? defaultArtifactDir : undefined);

    // Öncelikli kayıtları incele -> Otobüsler ekranına İnceleme Önerisi filtresiyle gider ve aktif filtre çipini gösterir
    await page.getByTestId('overview-priority-cta').click();
    await expect(page.getByRole('heading', { name: 'Otobüsler' })).toBeVisible();
    await expect(page.getByTestId('fleet-active-filters')).toContainText('İnceleme Önerisi');
    await page.getByTestId('fleet-clear-filters-btn').click();
    await expect(page.getByTestId('fleet-active-filters')).toHaveCount(0);

    // 2) Otobüsler -> Tümü / CNG / Motorin sekmeleri + Liste / Kartlar görünüm geçişi
    await page.getByTestId('fleet-fuel-cng').click();
    await expect(page.getByText('42 BLD 104')).toBeVisible();
    await expect(page.getByText('42 BLD 318')).toHaveCount(0);

    await page.getByTestId('fleet-fuel-diesel').click();
    await expect(page.getByText('42 BLD 318')).toBeVisible();
    await expect(page.getByText('42 BLD 104')).toHaveCount(0);

    // Risk rehberi açılır/kapanır ("Nasıl belirleniyor?")
    await page.getByTestId('risk-guide-toggle').click();
    await expect(page.getByTestId('risk-guide-panel')).toBeVisible();
    await expect(page.getByTestId('risk-guide-panel')).toContainText('Önleyici İzleme');
    await page.getByTestId('risk-guide-toggle').click();
    await expect(page.getByTestId('risk-guide-panel')).toHaveCount(0);

    await page.getByTestId('fleet-fuel-all').click();
    await page.getByTestId('fleet-layout-grid').click();
    await expect(page.getByTestId('fleet-cards-grid')).toBeVisible();
    await expect(page.getByTestId('fleet-card-101')).toBeVisible();
    await expect(page.getByTestId('fleet-card-101')).toHaveAttribute('data-risk', 'risky');
    await expect(page.getByTestId('fleet-card-202')).toBeVisible();
    await expect(page.getByTestId('fleet-card-202')).toHaveAttribute('data-risk', 'safe');

    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/fleet-cards-light-1440x900.png`,
        fullPage: false,
        animations: 'disabled',
      });
    }

    // 3) İncele butonuyla araç analiz kartı çekmecesi açılır, sade teşhis ve grafik görünür, klima metni yoktur
    await page.getByTestId('fleet-inspect-btn-101').click();
    const drawer = page.getByTestId('fleet-dossier-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('42 BLD 104');
    await expect(drawer.getByTestId('dossier-plain-verdict')).toBeVisible();
    await expect(drawer.getByTestId('dossier-plain-verdict')).toContainText(
      'Neden İnceleme Öneriliyor?'
    );
    await expect(drawer).toContainText('Çoklu Algoritma Analiz Özeti');
    await expect(drawer).toContainText('CNG İstatistiksel Süreç Kontrolü');
    expect(await drawer.innerText()).not.toMatch(/Olası Doğal|klima|kalorifer/i);

    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/fleet-dossier-light-1440x900.png`,
        fullPage: false,
        animations: 'disabled',
      });
    }

    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);

    // 4) Veri Merkezi ve Denetim: Yerel veri güvencesi, sürükle-bırak alanı ve kalıcı aktarım geçmişi
    await sidebar.getByRole('button', { name: 'Veri Merkezi ve Denetim' }).click();
    await expect(page.getByRole('heading', { name: 'Veri Merkezi ve Denetim' })).toBeVisible();
    await expect(page.getByTestId('local-storage-banner')).toContainText('SQLite (Yerel)');
    await expect(page.getByTestId('datacenter-dropzone')).toBeVisible();
    await expect(page.getByTestId('ingestion-batches-table')).toContainText('filo_yakit_2026.xlsx');
    await expect(page.getByText('Kayıtlı Filo Envanteri (2 Otobüs)')).toBeVisible();

    if (screenshotDir) {
      await page.screenshot({
        path: `${screenshotDir}/datacenter-light-1440x900.png`,
        fullPage: false,
        animations: 'disabled',
      });
    }

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
      { width: 1100, height: 700 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflow).toBe(false);
    }
  });

  test('Konya Büyükşehir Belediyesi otobüsü açılış animasyonu karanlıkta marş, farların açılması ve tam görünüm aşamalarını kusursuz işler', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await registerMockApiRoutes(page);

    const defaultArtifactDir =
      'C:/Users/musta/.gemini/antigravity/brain/4db176fd-8228-48bc-8e7d-2815926496fe';
    const screenshotDir =
      process.env.UI_SCREENSHOT_DIR ??
      (fs.existsSync(defaultArtifactDir) ? defaultArtifactDir : undefined);

    // 1. Kare: Yavaş makro kayar LED far açılışı (1150 ms) - sıfır yazı, buton ve blur
    await page.goto('/?splashFreeze=1150');
    const splashRoot = page.getByTestId('konya-startup-splash');
    await expect(splashRoot).toBeVisible();
    await expect(splashRoot).toHaveAttribute('data-scene', 'front-kayar-far');
    const emptyTextAndButtons = await page.evaluate(() => {
      const root = document.querySelector(
        '[data-testid="konya-startup-splash"]'
      ) as HTMLElement | null;
      return {
        text: root?.innerText.trim() ?? 'missing',
        buttons: root?.querySelectorAll('button').length ?? -1,
        filters: root?.querySelectorAll('filter').length ?? -1,
      };
    });
    expect(emptyTextAndButtons.text).toBe('');
    expect(emptyTextAndButtons.buttons).toBe(0);
    expect(emptyTextAndButtons.filters).toBe(0);
    await page.waitForFunction(() => {
      const img = document.querySelector(
        '[data-testid="splash-layer-front-dark"]'
      ) as HTMLImageElement | null;
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    if (screenshotDir) {
      await page.screenshot({ path: `${screenshotDir}/splash-cinema-1-kayar-far.png` });
    }

    // 2. Kare: Tam karşıdan stüdyo keskinliğinde Bi-LED farlar (2150 ms)
    await page.goto('/?splashFreeze=2150');
    await expect(splashRoot).toHaveAttribute('data-scene', 'front-sharp');
    if (screenshotDir) {
      await page.screenshot({ path: `${screenshotDir}/splash-cinema-2-front-sharp.png` });
    }

    // 3. Kare: Siyah dip kesimi sonrası doğrudan tam 90° yan görünüm (4050 ms)
    await page.goto('/?splashFreeze=4050');
    await expect(splashRoot).toHaveAttribute('data-scene', 'side-lit');
    await page.waitForFunction(() => {
      const img = document.querySelector(
        '[data-testid="splash-layer-side-stationary"]'
      ) as HTMLImageElement | null;
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    if (screenshotDir) {
      await page.screenshot({ path: `${screenshotDir}/splash-cinema-4-side-lit.png` });
    }

    // 4. Kare: Dual-Band paralaksla gerçekçi yolda sürüş (5800 ms)
    await page.goto('/?splashFreeze=5800');
    await expect(splashRoot).toHaveAttribute('data-scene', 'side-driving');
    const drivingTextCheck = await page.evaluate(() => {
      const root = document.querySelector(
        '[data-testid="konya-startup-splash"]'
      ) as HTMLElement | null;
      return {
        text: root?.innerText.trim() ?? 'missing',
        buttons: root?.querySelectorAll('button').length ?? -1,
      };
    });
    expect(drivingTextCheck.text).toBe('');
    expect(drivingTextCheck.buttons).toBe(0);
    await page.waitForFunction(() => {
      const img = document.querySelector(
        '[data-testid="splash-layer-side-driving"]'
      ) as HTMLImageElement | null;
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    if (screenshotDir) {
      await page.screenshot({ path: `${screenshotDir}/splash-cinema-5-driving-real.png` });
    }

    // Escape ile kapanıp ana ekrana geçiş
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('konya-startup-splash')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Filo Yakıt Analizi' })).toBeVisible();

    // Sağ tık menüsünden "Açılış Animasyonunu Oynat" ile tekrar başlatılabilme + Escape ile kapatma
    await page.locator('main').click({ button: 'right', position: { x: 200, y: 200 } });
    await page.getByTestId('ctx-replay-splash').click();
    await expect(page.getByTestId('konya-startup-splash')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('konya-startup-splash')).toHaveCount(0);

    // Yerel masaüstü Electron splash.html dosyasının 4 temel MAN katmanını + cold-start marş sesini yüklediğini doğrula
    const desktopSplashPath = path
      .resolve(FRONTEND_ROOT, '..', 'desktop', 'splash.html')
      .replace(/\\/g, '/');
    await page.setViewportSize({ width: 1120, height: 630 });
    await page.goto(`file:///${desktopSplashPath}?freeze=5800`);
    await expect(page.getByTestId('desktop-konya-splash')).toBeVisible();
    const desktopState = await page.evaluate(() => {
      const ids = ['layerFrontDark', 'layerFrontLit', 'layerSideStationary', 'layerSideDriving'];
      const imgsOk = ids.every((id) => {
        const el = document.getElementById(id) as HTMLImageElement | null;
        return Boolean(el && el.complete && el.naturalWidth > 0);
      });
      const audioEl = document.getElementById('starterAudio') as HTMLAudioElement | null;
      return {
        imgsOk,
        audioSrc: audioEl?.getAttribute('src') ?? '',
        bodyText: document.body.innerText.trim(),
      };
    });
    expect(desktopState.imgsOk).toBe(true);
    expect(desktopState.audioSrc).toContain('man-starter.mp3');
    expect(desktopState.bodyText).toBe('');
  });
});
