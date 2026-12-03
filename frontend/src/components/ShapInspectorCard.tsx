import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Cpu,
  Eye,
  HelpCircle,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import type { AnomalyItem } from '../api/types';
import {
  buildEnvironmentalContextTR,
  buildPlainAnomalyDiagnosticTR,
  formatNumberTR,
  getAlgorithmTranslatorTR,
  humanizeInspectionReasonTR,
  ruleLabelTR,
  rulePlainDescriptionTR,
  severityBadgeClass,
  severityLabelTR,
} from '../lib/formatters';

interface ShapInspectorCardProps {
  anomaly: AnomalyItem | null;
  unitLabel: string;
}

const CONTEXT_LABELS_TR: Record<string, string> = {
  consumption_m3_per_100km: 'Gerçekleşen Tüketim (m³/100km)',
  baseline_mean: 'Araç Normal Ortalaması',
  vehicle_mean_m3_per_100km: 'Araç Normal Ortalaması (m³/100km)',
  spc_ucl: 'Üst Normal Sınır (3σ)',
  ewma_value: 'Son Dolum Eğilimi (EWMA)',
  cusum_value: 'Birikmiş Fazla Yakıt (CUSUM)',
  delta_km: 'Alımlar Arası Mesafe (km)',
  volume_m3: 'Alınan CNG (m³)',
  volume_liters: 'Alınan Motorin (L)',
  delta_hours: 'Önceki Dolumdan Geçen Süre (Saat)',
  station_median_liters: 'İstasyon Emsal Ortalaması (L)',
  station_name: 'İstasyon',
  garage_name: 'Garaj',
  hour_of_day: 'İşlem Saati',
};

export function ShapInspectorCard({
  anomaly,
  unitLabel,
}: ShapInspectorCardProps): React.ReactElement {
  const [activeRuleHint, setActiveRuleHint] = useState<string | null>(null);
  const [showTechProof, setShowTechProof] = useState<boolean>(false);

  if (!anomaly) {
    return (
      <div className="surface-card p-6 flex flex-col items-center justify-center text-center min-h-[340px]">
        <Cpu className="w-9 h-9 text-[var(--text-muted)] mb-3" />
        <h4 className="text-sm font-semibold text-[var(--text-primary)]">
          Seçili Dolumun Anlaşılır Açıklaması ve Etki Terazisi
        </h4>
        <p className="text-xs text-[var(--text-secondary)] mt-1.5 max-w-xs leading-relaxed">
          Bir dolum kaydının neden işaretlendiğini basit dille okumak ve hangi ölçümün ne kadar etki
          ettiğini görmek için tablodan <strong>Detaylı İncele</strong> butonuna tıklayın.
        </p>
      </div>
    );
  }

  const riskScore100 = Math.round(anomaly.ml_risk_score * 100);
  const riskVerdictTR =
    riskScore100 >= 80
      ? 'Yüksek İnceleme Önceliği'
      : riskScore100 >= 60
        ? 'Belirgin Olağan Dışı Durum'
        : 'İzleme Düzeyi Fark';

  const envInfo = buildEnvironmentalContextTR(anomaly.engine_type, anomaly.triggered_rules);
  const plainDiag = buildPlainAnomalyDiagnosticTR(anomaly);

  const maxAbs = Math.max(...anomaly.shap_values.map((s) => Math.abs(s.shap_delta)), 0.05);
  const totalAbs = anomaly.shap_values.reduce((acc, s) => acc + Math.abs(s.shap_delta), 0) || 1;

  const contextEntries = Object.entries(anomaly.context ?? {}).filter(
    ([, v]) => v !== null && v !== undefined && String(v) !== ''
  );

  return (
    <div className="surface-card p-5 space-y-4">
      {/* 1. Üst Başlık ve İnceleme Öncelik Çubuğu */}
      <div className="space-y-3 border-b border-[var(--border-subtle)] pb-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[var(--status-warning)] shrink-0" />
            <span className="font-mono font-bold text-base text-[var(--text-primary)]">
              {anomaly.plate_number}
            </span>
          </div>
          <span
            className={`text-[11px] font-bold px-2.5 py-0.5 rounded border ${severityBadgeClass(
              anomaly.severity
            )}`}
          >
            {severityLabelTR(anomaly.severity)}
          </span>
        </div>

        <div className="surface-subtle p-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[var(--text-secondary)] font-semibold">
              {plainDiag.whatHappenedTR}
            </span>
            <span className="font-mono font-bold text-[var(--text-primary)]">
              {riskVerdictTR} ({(anomaly.ml_risk_score * 100).toFixed(0)}/100)
            </span>
          </div>
          <div className="h-2 w-full rounded bg-[var(--bg-muted)] overflow-hidden">
            <div
              className={`h-full rounded ${
                riskScore100 >= 80
                  ? 'bg-[var(--status-critical)]'
                  : riskScore100 >= 60
                    ? 'bg-[var(--status-warning)]'
                    : 'bg-[var(--series-cng)]'
              }`}
              style={{ width: `${Math.max(8, riskScore100)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pt-0.5">
            <span>{anomaly.triggered_rules.length} / 5 bağımsız kontrol doğruladı</span>
            <span>
              Tahmini Fazla Yakıt:{' '}
              <strong className="text-[var(--text-primary)] font-mono">
                +{formatNumberTR(anomaly.estimated_excess_fuel, 1)} {unitLabel}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* 2. Basit Dille Neden Riskli? + İlk Kontrol Adımı + Doğal Faktör Notu */}
      <div className="surface-subtle p-3.5 text-xs leading-relaxed space-y-2">
        {(() => {
          const humanizedExp = humanizeInspectionReasonTR(anomaly.explanation_tr);
          return (
            <div>
              <span className="text-[var(--accent-ink)] font-bold block mb-0.5">
                Basit Dille Neden İşaretlendi?
              </span>
              <p className="text-[var(--text-primary)]">{plainDiag.whyRiskyPlainTR}</p>
              {humanizedExp && humanizedExp !== plainDiag.whyRiskyPlainTR && (
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">{humanizedExp}</p>
              )}
            </div>
          );
        })()}

        <div className="pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] flex items-start gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0 mt-0.5" />
          <span>
            <strong>Önerilen İlk Saha Adımı:</strong> {plainDiag.firstActionTR}
          </span>
        </div>

        <div className="pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] flex items-start gap-1.5">
          <CloudSun className="w-3.5 h-3.5 text-[var(--status-warning)] shrink-0 mt-0.5" />
          <span>{envInfo.shortNaturalHint}</span>
        </div>
      </div>

      {/* 3. Algoritma Tercümanı (Detaylı incelemek isteyenler için model açıklamaları) */}
      <div className="space-y-2">
        <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
          Bu Kaydı Yakalayan Modeller (Grafikte nasıl okunacağını görmek için tıklayın):
        </div>
        <div className="flex flex-wrap gap-1.5">
          {anomaly.triggered_rules.map((rule) => {
            const isOpen = activeRuleHint === rule;
            return (
              <button
                key={rule}
                type="button"
                onClick={() => setActiveRuleHint(isOpen ? null : rule)}
                className={`text-[11px] px-2.5 py-1 rounded-md border inline-flex items-center gap-1 transition ${
                  isOpen
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] border-[var(--accent-primary)] font-semibold'
                    : 'surface-subtle hover:border-[var(--accent-primary)] text-[var(--text-primary)]'
                }`}
              >
                <span>{ruleLabelTR(rule)}</span>
                <HelpCircle className="w-3 h-3 opacity-75" />
              </button>
            );
          })}
        </div>
        {activeRuleHint &&
          (() => {
            const trans = getAlgorithmTranslatorTR(activeRuleHint);
            return (
              <div className="surface-subtle p-3 text-xs space-y-1.5 leading-relaxed animate-scene-in border-l-2 border-l-[var(--accent-primary)]">
                <strong className="text-[var(--text-primary)] block">
                  {ruleLabelTR(activeRuleHint)} Nedir? — {trans.everydayTitleTR}
                </strong>
                <p className="text-[var(--text-secondary)]">
                  {rulePlainDescriptionTR(activeRuleHint)}
                </p>
                <p className="text-[11px] text-[var(--accent-ink)] font-medium">
                  Grafikte Nasıl Görünür? {trans.chartHowToReadTR}
                </p>
              </div>
            );
          })()}
      </div>

      {/* 4. Çift Yönlü Görsel Faktör Etki Terazisi */}
      {anomaly.shap_values.length > 0 && (
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
              <Scale className="w-3.5 h-3.5 text-[var(--accent-ink)]" /> Hangi Ölçüm Ne Kadar
              Etkiledi?
            </span>
          </div>

          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider px-1">
            <span className="text-[var(--status-normal-fg)]">← Normalleştiren</span>
            <span className="text-[var(--text-muted)]">Denge (0)</span>
            <span className="text-[var(--status-critical-fg)]">Şüpheyi Artıran →</span>
          </div>

          <div className="space-y-2.5" data-testid="shap-diverging-balance">
            {anomaly.shap_values.map((item) => {
              const isRiskIncreasing = item.shap_delta >= 0;
              const halfWidthPct = Math.min(
                100,
                Math.max(6, Math.round((Math.abs(item.shap_delta) / maxAbs) * 100))
              );
              const sharePct = Math.round((Math.abs(item.shap_delta) / totalAbs) * 100);

              return (
                <div key={item.feature_key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[var(--text-primary)] truncate">
                      {item.feature_label_tr}{' '}
                      <span className="text-[var(--text-muted)] font-mono text-[11px]">
                        ({formatNumberTR(item.feature_value, 1)})
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          isRiskIncreasing ? 'badge-critical' : 'badge-normal'
                        }`}
                      >
                        %{sharePct} etki
                      </span>
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          isRiskIncreasing
                            ? 'text-[var(--status-critical-fg)]'
                            : 'text-[var(--status-normal-fg)]'
                        }`}
                      >
                        {item.shap_delta >= 0 ? '+' : ''}
                        {item.shap_delta.toFixed(3)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 h-2 rounded bg-[var(--bg-muted)] overflow-hidden relative">
                    <div className="flex justify-end pr-0.5 border-r border-[var(--border-control)]">
                      {!isRiskIncreasing && (
                        <div
                          style={{ width: `${halfWidthPct}%` }}
                          className="h-full rounded-l bg-[var(--status-normal)]"
                        />
                      )}
                    </div>
                    <div className="flex justify-start pl-0.5">
                      {isRiskIncreasing && (
                        <div
                          style={{ width: `${halfWidthPct}%` }}
                          className="h-full rounded-r bg-[var(--status-critical)]"
                        />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 5. Detaylı Matematiksel Kanıt ve Veri Kısıtı Katmanı */}
      <div className="pt-2.5 border-t border-[var(--border-subtle)]">
        <button
          type="button"
          data-testid="shap-detail-inspect-btn"
          onClick={() => setShowTechProof((s) => !s)}
          className="btn-secondary w-full justify-between"
        >
          <span className="inline-flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
            <span>Teknik & Matematiksel Kanıt Detayı</span>
          </span>
          {showTechProof ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showTechProof && (
          <div
            data-testid="shap-technical-proof"
            className="mt-2.5 surface-subtle p-3.5 space-y-2 text-xs animate-scene-in"
          >
            <div className="flex items-center justify-between text-[var(--text-secondary)]">
              <span>İstatistiksel Sapma Ölçütü:</span>
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {formatNumberTR(anomaly.statistical_metric, 3)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[var(--text-secondary)]">
              <span>Isolation Forest Karar Skoru:</span>
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {anomaly.ml_risk_score.toFixed(4)}
              </span>
            </div>
            {contextEntries.map(([k, v]) => (
              <div
                key={k}
                className="flex items-center justify-between text-[var(--text-secondary)] gap-2"
              >
                <span className="truncate">{CONTEXT_LABELS_TR[k] ?? k}:</span>
                <span className="font-mono font-semibold text-[var(--text-primary)] truncate">
                  {typeof v === 'number' ? formatNumberTR(v, 2) : String(v)}
                </span>
              </div>
            ))}
            <div className="pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] leading-relaxed">
              {envInfo.missingDataCaveat}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
