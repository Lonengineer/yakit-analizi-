import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronDown, ChevronUp, Eye, Info, Scale, ShieldCheck, ShieldX } from 'lucide-react';
import { apiClient } from '../api/client';
import { ChartReadingGuideStrip } from '../components/AnnotatedCharts';
import { useTheme } from '../lib/ThemeContext';
import { useTimeFilter } from '../lib/TimeFilterContext';
import { benfordConformityMetaTR, formatNumberTR } from '../lib/formatters';

const BAROMETER_STEPS = [
  { level: 1, label: 'Tam Doğal' },
  { level: 2, label: 'Uyumlu' },
  { level: 3, label: 'Sınırda' },
  { level: 4, label: 'Müdahale Şüphesi' },
] as const;

export function BenfordForensicsTab(): React.ReactElement {
  const { chartPalette, isLight } = useTheme();
  const { timeWindow } = useTimeFilter();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [showMathProof, setShowMathProof] = useState(false);

  const benfordQuery = useQuery({
    queryKey: ['benford-reports', timeWindow.startDate ?? 'ALL', timeWindow.endDate ?? 'ALL'],
    queryFn: () => apiClient.getBenfordReports(timeWindow),
  });

  const reports = benfordQuery.data ?? [];
  const activeReport = reports[selectedIndex] ?? reports[0] ?? null;
  const isZeroBasedDigitMode = Boolean(activeReport && '0' in activeReport.expected_freq);

  const chartData = useMemo(() => {
    if (!activeReport) return [];
    const keys = Object.keys(activeReport.expected_freq).sort((a, b) => Number(a) - Number(b));
    const domain = keys.length > 0 ? keys : Array.from({ length: 9 }, (_, i) => String(i + 1));
    return domain.map((d) => {
      const obs = Number(((activeReport.observed_freq[d] ?? 0) * 100).toFixed(2));
      const exp = Number(((activeReport.expected_freq[d] ?? 0) * 100).toFixed(2));
      const cnt = activeReport.observed_counts?.[d] ?? 0;
      return {
        digit: isZeroBasedDigitMode ? `2. Rakam: ${d}` : `${d} ile başlayan`,
        shortDigit: d,
        gozlenen: obs,
        teorik: exp,
        fark: Number((obs - exp).toFixed(2)),
        adet: cnt,
      };
    });
  }, [activeReport, isZeroBasedDigitMode]);

  const maxDeviationDigit = useMemo(() => {
    if (chartData.length === 0) return null;
    return [...chartData].sort((a, b) => Math.abs(b.fark) - Math.abs(a.fark))[0] ?? null;
  }, [chartData]);

  const meta = activeReport ? benfordConformityMetaTR(activeReport.conformity_status) : null;
  const criticalFill = isLight ? '#be123c' : '#fb7185';
  const warningFill = isLight ? '#d97706' : '#fbbf24';

  return (
    <div className="space-y-4">
      {/* Kullanıcı İçin Sade Rehber Şeridi */}
      <div className="surface-card p-3.5 text-xs text-[var(--text-secondary)] flex items-start gap-2.5">
        <Info className="w-4 h-4 text-[var(--accent-ink)] shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-[var(--text-primary)]">
            Bu Grafik Nasıl Yorumlanır? (Fiş Rakam Doğallık Kontrolü):
          </strong>{' '}
          Otomatik pompa dolumlarında litre/m³ küsuratları tüm rakamlara doğal bir eğriyle (yeşil
          çizgi) dağılır. Eğer bir istasyonda belirli rakamların çubuğu kırmızıya dönüp yeşil
          çizgiyi belirgin aşıyorsa, <strong>sabit litreli/yuvarlanmış dolum alışkanlığı</strong>{' '}
          veya <strong>elle fiş girişi</strong> olup olmadığı saha kayıtlarıyla kontrol edilmelidir.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Sol Kapsam Seçici Liste */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Scale className="w-4 h-4 text-[var(--accent-ink)]" />
            İncelenen İstasyon ve Filo Kapsamları
          </h3>
          {reports.length === 0 ? (
            <div className="surface-card p-6 text-xs text-[var(--text-muted)]">
              Rakam dağılım analizi için ikmal verisi bekleniyor.
            </div>
          ) : (
            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {reports.map((rep, idx) => {
                const itemMeta = benfordConformityMetaTR(rep.conformity_status);
                const active = idx === selectedIndex;
                return (
                  <button
                    key={rep.id}
                    type="button"
                    onClick={() => setSelectedIndex(idx)}
                    className={`w-full text-left rounded-lg p-3 transition border ${
                      active
                        ? 'nav-item-active border-[var(--accent-border)]'
                        : 'surface-card hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs text-[var(--text-primary)] truncate">
                        {rep.scope_name}
                      </span>
                      {rep.is_manipulated_suspect ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded badge-critical shrink-0">
                          <ShieldX className="w-3 h-3" /> {itemMeta.shortBadgeTR}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded badge-normal shrink-0">
                          <ShieldCheck className="w-3 h-3" /> {itemMeta.shortBadgeTR}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>{rep.sample_size.toLocaleString('tr-TR')} fiş incelendi</span>
                      <span>
                        {rep.is_manipulated_suspect ? 'Yığılma tespit edildi' : 'Doğal dağılım'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Sağ Ana Görsel Barometre, Açıklamalı Grafik ve Detaylı İnceleme Paneli */}
        <div className="lg:col-span-2 surface-card p-5 space-y-4">
          {activeReport && meta ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
                <div className="space-y-1">
                  <h4 className="text-base font-bold text-[var(--text-primary)]">
                    {activeReport.scope_name} —{' '}
                    {isZeroBasedDigitMode
                      ? 'İkinci Anlamlı Rakam (0..9) Doğallık Analizi'
                      : 'İlk Rakam (1..9) Doğallık Analizi'}
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)]">{meta.summaryTR}</p>
                </div>
                <span
                  data-testid="benford-status-badge-tr"
                  className={`text-xs font-semibold px-3 py-1 rounded ${meta.toneClass}`}
                >
                  {meta.labelTR}
                </span>
              </div>

              {/* 4 Kademeli Görsel Doğallık Barometresi */}
              <div className="surface-subtle p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Fiş Dağılım Doğallık Ölçeği
                  </span>
                  <span className="tabular-nums">
                    İncelenen Fiş: {activeReport.sample_size.toLocaleString('tr-TR')} adet
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5" data-testid="benford-barometer">
                  {BAROMETER_STEPS.map((st) => {
                    const active = meta.level === st.level;
                    const passed = meta.level >= st.level;
                    const color =
                      st.level === 1 || st.level === 2
                        ? 'bg-[var(--status-normal)]'
                        : st.level === 3
                          ? 'bg-[var(--status-warning)]'
                          : 'bg-[var(--status-critical)]';
                    return (
                      <div key={st.level} className="space-y-1">
                        <div
                          className={`h-2 rounded transition-all ${
                            passed ? color : 'bg-[var(--bg-muted)]'
                          } ${active ? 'ring-2 ring-[var(--accent-primary)]/40' : 'opacity-70'}`}
                        />
                        <div
                          className={`text-[10px] text-center font-semibold ${
                            active ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {st.label}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <ChartReadingGuideStrip
                normalLabel="Yeşil çizgi (doğal pompa dağılım beklentisi)"
                thresholdLabel="Çubuğun yeşil çizgiden >2,5 puan sapması"
                anomalyLabel="Kırmızı çubuk = Belirli rakamda aşırı fiş yığılması"
              />

              {/* Açıklamalı Grafik: Yalnızca gerçekten sapan rakamlar kırmızı/turuncu vurgulanır */}
              <div className="h-[255px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={chartData}
                    margin={{ top: 20, right: 14, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={chartPalette.grid}
                      vertical={false}
                    />
                    <XAxis dataKey="shortDigit" stroke={chartPalette.axis} fontSize={11} />
                    <YAxis unit="%" stroke={chartPalette.axis} fontSize={11} width={48} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: chartPalette.tooltipBg,
                        borderColor: chartPalette.tooltipBorder,
                        color: chartPalette.tooltipText,
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                      formatter={(val: number, name: string) => [
                        `%${formatNumberTR(val, 2)}`,
                        name,
                      ]}
                      labelFormatter={(lbl) => `Rakam: ${String(lbl)}`}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', color: chartPalette.legendText }} />
                    <Bar
                      dataKey="gozlenen"
                      name="Gerçekleşen Fiş Oranı (%)"
                      fill={chartPalette.cngSeries}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                      isAnimationActive={false}
                    >
                      {chartData.map((entry) => (
                        <Cell
                          key={entry.shortDigit}
                          fill={
                            Math.abs(entry.fark) >= 2.5
                              ? criticalFill
                              : Math.abs(entry.fark) >= 1.5
                                ? warningFill
                                : chartPalette.cngSeries
                          }
                        />
                      ))}
                    </Bar>
                    <Line
                      type="monotone"
                      dataKey="teorik"
                      name="Doğal Beklenen Oran (%)"
                      stroke={chartPalette.cngSecondary}
                      strokeWidth={2.5}
                      isAnimationActive={false}
                    />
                    {maxDeviationDigit && Math.abs(maxDeviationDigit.fark) >= 2.0 && (
                      <ReferenceDot
                        x={maxDeviationDigit.shortDigit}
                        y={maxDeviationDigit.gozlenen}
                        r={5}
                        fill={criticalFill}
                        stroke="#ffffff"
                        strokeWidth={1.5}
                        label={{
                          value: `En Fazla Sapma (${maxDeviationDigit.fark >= 0 ? '+' : ''}%${formatNumberTR(maxDeviationDigit.fark, 1)})`,
                          position: 'top',
                          fill: criticalFill,
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              {/* Sade Yorum + En Çok Sapan Rakam Özeti */}
              <div
                className={`rounded-lg p-3.5 text-xs leading-relaxed space-y-1.5 ${
                  activeReport.is_manipulated_suspect ? 'badge-critical' : 'badge-normal'
                }`}
              >
                <div className="font-medium">{activeReport.report_tr}</div>
                {maxDeviationDigit && (
                  <div className="pt-1.5 border-t border-current/15 text-[11px] flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Grafikte en belirgin fark{' '}
                      <strong>&ldquo;{maxDeviationDigit.shortDigit}&rdquo;</strong> rakamında: Doğal
                      beklenti <strong>%{formatNumberTR(maxDeviationDigit.teorik, 1)}</strong> iken
                      gerçekleşen <strong>%{formatNumberTR(maxDeviationDigit.gozlenen, 1)}</strong>{' '}
                      ({maxDeviationDigit.adet.toLocaleString('tr-TR')} adet fiş).
                    </span>
                  </div>
                )}
              </div>

              {/* Detaylı İncele Butonu: Rakam Tablosu & İstatistiksel Kanıt */}
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <button
                  type="button"
                  data-testid="benford-detail-inspect-btn"
                  onClick={() => setShowMathProof((s) => !s)}
                  className="btn-secondary w-full justify-between"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                    <span>
                      İstatistiksel & Adli Kanıt Detayları (Rakam Tablosu, χ², p-Değeri ve MAD)
                    </span>
                  </span>
                  {showMathProof ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>

                {showMathProof && (
                  <div className="mt-3.5 space-y-3.5 animate-scene-in">
                    <div
                      data-testid="benford-math-proof"
                      className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs"
                    >
                      <div className="surface-subtle p-3.5">
                        <div className="text-[var(--text-secondary)]">
                          Nigrini Ortalama Sapma (MAD)
                        </div>
                        <div className="font-mono text-base font-bold text-[var(--text-primary)] mt-0.5">
                          {activeReport.mad_value.toFixed(4)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-1">
                          {isZeroBasedDigitMode
                            ? '2. rakam için 0.012 üzeri değerler yapay kümelenmeye işaret eder.'
                            : '1. rakam için 0.015 üzeri değerler doğal dağılımdan ciddi sapmayı gösterir.'}
                        </div>
                      </div>
                      <div className="surface-subtle p-3.5">
                        <div className="text-[var(--text-secondary)]">
                          Ki-Kare Test İstatistiği (χ²)
                        </div>
                        <div className="font-mono text-base font-bold text-[var(--text-primary)] mt-0.5">
                          {activeReport.chi2_stat.toFixed(2)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-1">
                          {isZeroBasedDigitMode
                            ? '9 serbestlik derecesinde kritik eşik: 16.92 (α=0.05).'
                            : '8 serbestlik derecesinde kritik eşik: 15.51 (α=0.05).'}
                        </div>
                      </div>
                      <div className="surface-subtle p-3.5">
                        <div className="text-[var(--text-secondary)]">
                          Olasılık Değeri (p-value)
                        </div>
                        <div className="font-mono text-base font-bold text-[var(--text-primary)] mt-0.5">
                          {activeReport.p_value.toFixed(4)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-1">
                          0.05 altı olması sapmanın tesadüfi dalgalanmayla açıklanamayacağını
                          gösterir.
                        </div>
                      </div>
                    </div>

                    {chartData.length > 0 && (
                      <div
                        data-testid="benford-digit-table"
                        className="surface-subtle p-3.5 overflow-x-auto"
                      >
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-2">
                          Rakam Bazlı Gözlenen vs. Beklenen Dağılım Tablosu
                        </div>
                        <table className="w-full text-xs text-left border-collapse">
                          <thead>
                            <tr className="border-b border-[var(--border-default)] text-[var(--text-secondary)]">
                              <th className="py-1.5 pr-3">Rakam</th>
                              <th className="py-1.5 pr-3 text-right">Fiş Adedi</th>
                              <th className="py-1.5 pr-3 text-right">Gözlenen (%)</th>
                              <th className="py-1.5 pr-3 text-right">Beklenen (%)</th>
                              <th className="py-1.5 text-right">Fark (Δ%)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                            {chartData.map((row) => (
                              <tr key={row.shortDigit} className="text-[var(--text-primary)]">
                                <td className="py-1.5 pr-3 font-bold">{row.shortDigit}</td>
                                <td className="py-1.5 pr-3 text-right">
                                  {row.adet.toLocaleString('tr-TR')}
                                </td>
                                <td className="py-1.5 pr-3 text-right">
                                  %{formatNumberTR(row.gozlenen, 2)}
                                </td>
                                <td className="py-1.5 pr-3 text-right text-[var(--text-secondary)]">
                                  %{formatNumberTR(row.teorik, 2)}
                                </td>
                                <td
                                  className={`py-1.5 text-right font-bold ${
                                    Math.abs(row.fark) >= 2.5
                                      ? 'text-[var(--status-critical-fg)]'
                                      : Math.abs(row.fark) >= 1.5
                                        ? 'text-[var(--status-warning-fg)]'
                                        : 'text-[var(--status-normal-fg)]'
                                  }`}
                                >
                                  {row.fark >= 0 ? '+' : ''}
                                  {formatNumberTR(row.fark, 2)} puan
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="py-16 text-center text-sm text-[var(--text-muted)]">
              Sol listeden bir denetim kapsamı seçin.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
