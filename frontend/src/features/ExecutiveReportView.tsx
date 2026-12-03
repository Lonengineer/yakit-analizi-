import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  CloudSun,
  Fuel,
  Info,
  Leaf,
  Printer,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { FuelType, OverviewKpi } from '../api/types';
import { ChartReadingGuideStrip } from '../components/AnnotatedCharts';
import { ChartSkeleton } from '../components/MotionPrimitives';
import { printExecutiveSummaryReport } from '../lib/exportUtils';
import { formatCurrencyTR, formatIntegerTR, formatNumberTR } from '../lib/formatters';
import { useTheme } from '../lib/ThemeContext';
import { useTimeFilter } from '../lib/TimeFilterContext';

interface ExecutiveReportViewProps {
  overview: OverviewKpi | undefined;
  cngPrice: number;
  dieselPrice: number;
  onOpenVehicleDossier: (vehicleId: number) => void;
  onNavigateAnomaly: (fuelType: FuelType, vehicleId?: number) => void;
}

export function ExecutiveReportView({
  overview,
  cngPrice,
  dieselPrice,
  onOpenVehicleDossier,
  onNavigateAnomaly,
}: ExecutiveReportViewProps): React.ReactElement {
  const { chartPalette, isLight } = useTheme();
  const { timeWindow, activeRangeLabelTR } = useTimeFilter();
  const [attrFilter, setAttrFilter] = useState<string>('ALL');

  const execQuery = useQuery({
    queryKey: [
      'executive-intelligence',
      timeWindow.startDate ?? 'ALL',
      timeWindow.endDate ?? 'ALL',
    ],
    queryFn: () => apiClient.getExecutiveIntelligence(timeWindow),
  });

  const data = execQuery.data;
  const cngRiskTL = (overview?.estimated_excess_cng_m3 ?? 0) * cngPrice;
  const dieselRiskTL = (overview?.estimated_excess_diesel_liters ?? 0) * dieselPrice;
  const totalRiskTL = cngRiskTL + dieselRiskTL;

  const attributionCounts = useMemo(() => {
    const items = data?.action_attributions ?? [];
    return {
      all: items.length,
      mechanical: items.filter((a) => a.attribution_category === 'MECHANICAL_CANDIDATE').length,
      pump: items.filter((a) => a.attribution_category === 'PUMP_DISPATCH_AUDIT').length,
      operational: items.filter((a) => a.attribution_category === 'OPERATIONAL_ROUTE_SHIFT').length,
    };
  }, [data]);

  const filteredAttributions = useMemo(() => {
    const items = data?.action_attributions ?? [];
    if (attrFilter === 'ALL') return items;
    return items.filter((a) => a.attribution_category === attrFilter);
  }, [data, attrFilter]);

  const criticalFill = isLight ? '#be123c' : '#fb7185';
  const normalFill = isLight ? '#0f766e' : '#2dd4bf';

  return (
    <div className="space-y-5" data-testid="executive-report-view">
      {/* Başlık ve Sunum / PDF Yazdırma Aksiyonu */}
      <header className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-[var(--border-default)]">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
            Yönetici Karar Özeti, İleri Analizler ve Sürdürülebilirlik Raporu
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Atölye vs. işletme görev yönlendirmesi, emsal filo kıyaslaması, depo üst sınır
            kontrolleri, mevsimsel dalga ayrımı ve karbon (CO₂e) etkisi
          </p>
        </div>

        <button
          type="button"
          data-testid="print-executive-report-btn"
          disabled={!data}
          onClick={() => {
            if (data) {
              printExecutiveSummaryReport({
                overview,
                intelligence: data,
                periodLabel: activeRangeLabelTR,
                cngPrice,
                dieselPrice,
              });
            }
          }}
          className="btn-primary"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>Yönetici Raporunu Yazdır / PDF</span>
        </button>
      </header>

      {execQuery.isLoading ? (
        <ChartSkeleton label="Yönetici karar raporu hazırlanıyor" />
      ) : execQuery.isError || !data ? (
        <div role="alert" className="surface-card badge-critical p-4 text-xs">
          Yönetici raporu verileri alınamadı ({String(execQuery.error)}).
        </div>
      ) : (
        <>
          {/* 1. Üst Stratejik Kartlar: Bütçe Korunumu, Karbon Ayak İzi, Yolcu Verimliliği, Atölye/Saha Adayları */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="surface-card p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                <span>Tahmini Bütçe Korunum Potansiyeli</span>
                <Wallet className="w-4 h-4 text-[var(--accent-ink)]" />
              </div>
              <div className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
                ~{formatCurrencyTR(totalRiskTL)}
              </div>
              <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                +{formatNumberTR(overview?.estimated_excess_cng_m3 ?? 0, 0)} m³ CNG · +
                {formatNumberTR(overview?.estimated_excess_diesel_liters ?? 0, 0)} L Motorin farkı
              </p>
            </div>

            <div className="surface-card p-4 space-y-1.5" data-testid="exec-carbon-card">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                <span>Önlenebilir Karbon Salımı (CO₂e)</span>
                <Leaf className="w-4 h-4 text-[var(--status-normal)]" />
              </div>
              <div className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
                {formatNumberTR(data.carbon_impact.total_co2e_tons, 2)} ton CO₂e
              </div>
              <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                IPCC/DEFRA Scope-1 ({formatIntegerTR(data.carbon_impact.total_co2e_kg)} kg CO₂e)
              </p>
            </div>

            <div className="surface-card p-4 space-y-1.5" data-testid="exec-passenger-card">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                <span>1.000 Yolcu Başına Yakıt</span>
                <Users className="w-4 h-4 text-[var(--series-cng)]" />
              </div>
              <div className="text-lg font-bold text-[var(--text-primary)] tabular-nums">
                {data.passenger_efficiency.passenger_data_available ? (
                  <>
                    {data.passenger_efficiency.cng_m3_per_1000_passengers !== null
                      ? `${formatNumberTR(data.passenger_efficiency.cng_m3_per_1000_passengers, 1)} m³`
                      : '—'}
                    {' / '}
                    {data.passenger_efficiency.diesel_liters_per_1000_passengers !== null
                      ? `${formatNumberTR(data.passenger_efficiency.diesel_liters_per_1000_passengers, 1)} L`
                      : '—'}
                  </>
                ) : (
                  'Yolcu Verisi Yok'
                )}
              </div>
              <p className="text-[11px] text-[var(--text-muted)] line-clamp-1">
                {data.passenger_efficiency.note_tr}
              </p>
            </div>

            <div className="surface-card p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                <span>Birimlere Göre İnceleme Dağılımı</span>
                <ClipboardList className="w-4 h-4 text-[var(--series-diesel)]" />
              </div>
              <div className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
                {attributionCounts.mechanical} Atölye · {attributionCounts.pump} Saha
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                +{attributionCounts.operational} hat/klima/gece vardiyası izlemesi
              </p>
            </div>
          </section>

          {/* 2. "Sorun Araçta mı, Pompa/Vardiyada mı?" Görev Yönlendirme Matrisi */}
          <section className="surface-card p-5 space-y-4" data-testid="exec-attribution-section">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[var(--accent-ink)]" />
                  1. Hangi Birim Neyi Kontrol Etmeli? (Atölye vs. Hareket/İstasyon Ayrımı)
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Kalıcı sarfiyat artışı olan otobüsleri doğrudan Bakım Atölyesine, kısa süreli/depo
                  üstü alımları ise Hareket ve İstasyon birimine yönlendirir
                </p>
              </div>

              <div className="inline-flex flex-wrap gap-1.5 text-xs">
                {[
                  { id: 'ALL', label: `Tümü (${attributionCounts.all})` },
                  {
                    id: 'MECHANICAL_CANDIDATE',
                    label: `Atölye Bakım (${attributionCounts.mechanical})`,
                  },
                  {
                    id: 'PUMP_DISPATCH_AUDIT',
                    label: `Pompa & Vardiya (${attributionCounts.pump})`,
                  },
                  {
                    id: 'OPERATIONAL_ROUTE_SHIFT',
                    label: `Hat & Klima (${attributionCounts.operational})`,
                  },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAttrFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-md font-medium border ${
                      attrFilter === tab.id
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] border-[var(--accent-primary)] font-semibold'
                        : 'surface-subtle text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredAttributions.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                Seçili kategoride yönlendirme bekleyen araç bulunmuyor.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[380px] overflow-y-auto pr-1">
                {filteredAttributions.slice(0, 16).map((item) => {
                  const isMech = item.attribution_category === 'MECHANICAL_CANDIDATE';
                  const isPump = item.attribution_category === 'PUMP_DISPATCH_AUDIT';
                  return (
                    <div
                      key={item.vehicle_id}
                      className="surface-subtle p-3.5 flex flex-col justify-between gap-2.5 text-xs"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2">
                            <strong className="font-mono text-sm text-[var(--text-primary)]">
                              {item.plate_number}
                            </strong>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                item.fuel_type === 'CNG' ? 'badge-cng' : 'badge-diesel'
                              }`}
                            >
                              {item.fuel_type === 'CNG' ? 'CNG' : 'Motorin'}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {item.garage_name}
                            </span>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              isPump ? 'badge-critical' : isMech ? 'badge-warning' : 'badge-normal'
                            }`}
                          >
                            {item.attribution_label_tr}
                          </span>
                        </div>

                        <p className="text-[var(--text-primary)] leading-snug">
                          {item.primary_evidence_tr}
                        </p>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          <strong>Sorumlu Birim:</strong> {item.recommended_unit_tr} ·{' '}
                          {item.confidence_note_tr}
                        </p>
                      </div>

                      <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                          Tahmini Fark: +{formatNumberTR(item.estimated_excess_fuel, 1)}{' '}
                          {item.fuel_unit}
                          {item.vehicle_net_excess_pct !== null &&
                          item.vehicle_net_excess_pct !== undefined
                            ? ` (Mevsim arındırılmış net: +%${formatNumberTR(item.vehicle_net_excess_pct, 0)})`
                            : ''}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenVehicleDossier(item.vehicle_id)}
                            className="btn-secondary py-1 px-2 text-[11px]"
                          >
                            360° Karne
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onNavigateAnomaly(item.fuel_type as FuelType, item.vehicle_id)
                            }
                            className="btn-secondary py-1 px-2 text-[11px]"
                          >
                            Grafikte Gör <ArrowRight className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3. İki Sütunlu İleri Denetim: (Sol) Kronik Emsal Üstü Araçlar & (Sağ) Depo Kapasite / Ardışık Fiş Aşımı */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Sol: Kronik Yüksek Tüketen Araçlar (Kohort Kıyaslaması) */}
            <div className="surface-card p-5 space-y-3" data-testid="exec-chronic-peers-card">
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  2. Emsallerinden Sürekli Fazla Yakan Kronik Araçlar
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Kendi geçmişine göre düz gittiği için tekil sınır grafiğinde gizli kalabilen, ama
                  aynı model/kasa emsal otobüslerden sürekli +%18 ve üzeri fazla tüketen araçlar
                </p>
              </div>

              {data.chronic_peer_outliers.length === 0 ? (
                <div className="py-8 px-4 rounded-lg surface-subtle text-center text-xs text-[var(--text-secondary)]">
                  <CheckCircle2 className="w-5 h-5 text-[var(--status-normal)] mx-auto mb-1.5" />
                  Seçili dönemde emsal kohort ortalamasından kronik olarak kopan araç saptanmadı.
                </div>
              ) : (
                <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                  {data.chronic_peer_outliers.map((peer) => (
                    <div key={peer.vehicle_id} className="surface-subtle p-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2">
                          <strong className="font-mono text-[var(--text-primary)]">
                            {peer.plate_number}
                          </strong>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {peer.cohort_label}
                          </span>
                        </span>
                        <span className="badge-critical px-2 py-0.5 rounded font-mono text-[10px] font-bold">
                          +%{formatNumberTR(peer.excess_pct_over_peers, 0)} emsal üstü
                        </span>
                      </div>
                      <p className="text-[var(--text-secondary)] leading-snug">
                        {peer.plain_summary_tr}
                      </p>
                      <div className="flex items-center justify-between pt-1 text-[11px]">
                        <span className="font-mono text-[var(--text-muted)]">
                          Emsal: {formatNumberTR(peer.cohort_median_metric, 1)} → Araç:{' '}
                          {formatNumberTR(peer.vehicle_median_metric, 1)} {peer.metric_unit}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onNavigateAnomaly(peer.fuel_type as FuelType, peer.vehicle_id)
                          }
                          className="text-[var(--accent-ink)] font-semibold hover:underline inline-flex items-center gap-1"
                        >
                          Grafiğini aç <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Sağ: Fiziksel Depo Kapasitesi Aşımı & 60 dk İçi Bölünmüş Fiş Denetimi */}
            <div className="surface-card p-5 space-y-3" data-testid="exec-tank-envelope-card">
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Fuel className="w-4 h-4 text-[var(--status-critical)]" />
                  3. Depo Kapasite Zarfı ve Ardışık Çift Fiş Kontrolü
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Tek fişte veya 60 dakika içindeki peş peşe iki fişte aracın tek depo üst zarfını
                  aşan fiziksel olarak olağan dışı dolumlar
                </p>
              </div>

              {data.tank_envelope_findings.length === 0 ? (
                <div className="py-8 px-4 rounded-lg surface-subtle text-center text-xs text-[var(--text-secondary)]">
                  <CheckCircle2 className="w-5 h-5 text-[var(--status-normal)] mx-auto mb-1.5" />
                  Seçili dönemde fiziksel depo üst zarfını aşan tekil veya ardışık dolum saptanmadı.
                </div>
              ) : (
                <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                  {data.tank_envelope_findings.map((tf) => (
                    <div
                      key={`${tf.fuel_type}-${tf.tx_id}`}
                      className="surface-subtle p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2">
                          <strong className="font-mono text-[var(--text-primary)]">
                            {tf.plate_number}
                          </strong>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {tf.timestamp_label} · {tf.location_name}
                          </span>
                        </span>
                        <span className="badge-critical px-2 py-0.5 rounded text-[10px] font-semibold">
                          {tf.finding_kind === 'SINGLE_OVERFILL'
                            ? 'Tek Fiş Kapasite Aşımı'
                            : '60 dk İçi Çift Fiş Aşımı'}
                        </span>
                      </div>
                      <p className="text-[var(--text-secondary)] leading-snug">
                        {tf.plain_summary_tr}
                      </p>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => onNavigateAnomaly(tf.fuel_type as FuelType, tf.vehicle_id)}
                          className="text-[var(--accent-ink)] font-semibold text-[11px] hover:underline inline-flex items-center gap-1"
                        >
                          Aracın dolum serisini incele <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* 4. Mevsimsel Filo Dalgası (Şehir Geneli Klima/Kış Yükü Ayrıştırması) */}
          <section className="surface-card p-5 space-y-3.5" data-testid="exec-seasonal-section">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <CloudSun className="w-4 h-4 text-[var(--series-diesel)]" />
                  4. Mevsimsel Filo Dalgası (Klima / Soğuk Hava Ortak Etkisi)
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Dış sıcaklık sensörü olmasa bile tüm filonun aynı dönemde birlikte ne kadar
                  yükselip düştüğünü ölçer; böylece yaz kliması artışı ile tekil araç arızası
                  birbirinden ayrılır
                </p>
              </div>
            </div>

            {!data.seasonal_adjustment_available || data.seasonal_waves.length === 0 ? (
              <div className="surface-subtle p-4 text-xs text-[var(--text-secondary)] flex items-center gap-2">
                <Info className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
                <span>
                  Seçili dönem mevsimsel karşılaştırma için tek bir zaman dilimini kapsıyor; çok
                  aylı görünüm için tarih filtresinden <strong>Tüm Dönem</strong> veya{' '}
                  <strong>Son 90 Gün</strong> seçebilirsiniz.
                </span>
              </div>
            ) : (
              <>
                <ChartReadingGuideStrip
                  normalLabel="Yıllık filo medyan çizgisi çevresi (±%8 mevsim bandı)"
                  thresholdLabel="+%8 üstü = Şehir geneli klima / kış ortak tüketim dalgası"
                  anomalyLabel="Kırmızı çubuklar tüm filonun birlikte yükseldiği ayları gösterir"
                />
                <div className="h-[230px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={data.seasonal_waves}
                      margin={{ top: 14, right: 16, left: 0, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={chartPalette.grid}
                        vertical={false}
                      />
                      <XAxis dataKey="period_label" stroke={chartPalette.axis} fontSize={11} />
                      <YAxis stroke={chartPalette.axis} fontSize={11} unit="%" width={52} />
                      <ReferenceLine y={0} stroke={chartPalette.baselineRef} strokeWidth={1.2} />
                      <ReferenceLine
                        y={8}
                        stroke={criticalFill}
                        strokeDasharray="4 4"
                        label={{
                          value: 'Mevsimsel Yük Sınırı (+%8)',
                          fill: criticalFill,
                          fontSize: 10,
                          position: 'insideTopRight',
                        }}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          const w = payload?.[0]?.payload as
                            (typeof data.seasonal_waves)[number] | undefined;
                          if (!active || !w) return null;
                          return (
                            <div className="surface-popover p-3 text-xs space-y-1 max-w-[260px]">
                              <strong className="font-mono text-[var(--text-primary)] block">
                                Dönem: {w.period_label}
                              </strong>
                              <div className="text-[var(--text-secondary)]">
                                Filo Ortalaması:{' '}
                                <strong className="font-mono text-[var(--text-primary)]">
                                  {formatNumberTR(w.fleet_median_metric, 1)} m³/100 km
                                </strong>{' '}
                                ({w.wave_pct >= 0 ? '+' : ''}%{formatNumberTR(w.wave_pct, 1)})
                              </div>
                              <p className="text-[11px] text-[var(--text-muted)]">
                                {w.interpretation_tr}
                              </p>
                            </div>
                          );
                        }}
                      />
                      <Bar
                        dataKey="wave_pct"
                        name="Filo Geneli Mevsimsel Değişim (%)"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={36}
                        isAnimationActive={false}
                      >
                        {data.seasonal_waves.map((entry) => (
                          <Cell
                            key={entry.period_label}
                            fill={entry.wave_pct >= 8.0 ? criticalFill : normalFill}
                          />
                        ))}
                      </Bar>
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </>
            )}

            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
              <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-warning)] shrink-0" />
              <span>
                Metodoloji Notu: Karbon dönüşümlerinde uluslararası IPCC 2006 Tier-1 ve UK
                DEFRA/DESNZ doğrudan yanma katsayıları ({data.carbon_impact.cng_factor_kg_per_m3} kg
                CO₂e/m³ CNG; {data.carbon_impact.diesel_factor_kg_per_l} kg CO₂e/L Motorin) esas
                alınmıştır.
              </span>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
