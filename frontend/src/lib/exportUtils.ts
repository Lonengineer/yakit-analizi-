import type {
  AnomalyItem,
  ExecutiveIntelligenceResponse,
  OverviewKpi,
  Vehicle360Dossier,
} from '../api/types';
import {
  CNG_DETECTORS,
  DIESEL_DETECTORS,
  formatCurrencyTR,
  formatIntegerTR,
  formatNumberTR,
  humanizeInspectionReasonTR,
} from './formatters';

function escapeCsvCell(val: unknown, delimiter = ';'): string {
  if (val === null || val === undefined) return '';
  const raw = typeof val === 'object' ? JSON.stringify(val) : String(val);
  const cleaned = raw.replace(/\r?\n/g, ' ');
  if (cleaned.includes('"') || cleaned.includes(delimiter)) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

/**
 * Türkçe Microsoft Excel ile doğrudan uyumlu (UTF-8 BOM + noktalı virgül ayraçlı) CSV metni üretir.
 */
export function buildCsvContent(
  headers: string[],
  rows: Array<Array<unknown>>,
  delimiter = ';'
): string {
  const bom = '\uFEFF';
  const headerLine = headers.map((h) => escapeCsvCell(h, delimiter)).join(delimiter);
  const bodyLines = rows.map((r) =>
    r.map((cell) => escapeCsvCell(cell, delimiter)).join(delimiter)
  );
  return bom + [headerLine, ...bodyLines].join('\r\n');
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const content = buildCsvContent(headers, rows);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportGenericObjectsToCsv<T>(filename: string, items: T[]): void {
  if (!items || items.length === 0) return;
  const first = items[0] as Record<string, unknown>;
  const keys = Object.keys(first);
  const rows = items.map((item) => {
    const rec = item as Record<string, unknown>;
    return keys.map((k) => {
      const v = rec[k];
      if (Array.isArray(v)) return v.join(', ');
      return v;
    });
  });
  downloadCsvFile(filename, keys, rows);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 360° Araç Karnesinden A4 kurumsal "Teknik Muayene ve Yakıt Denetim İş Emri" yazdırma penceresi açar.
 */
export function printVehicleInspectionSheet(
  dossier: Vehicle360Dossier,
  activeRangeLabelTR = 'Tüm Dönem'
): void {
  if (typeof window === 'undefined') return;
  const bus = dossier.vehicle;
  const detectors = bus.fuel_type === 'CNG' ? CNG_DETECTORS : DIESEL_DETECTORS;
  const statusLabel =
    bus.inspection_status === 'INSPECTION_RECOMMENDED'
      ? 'İNCELEME ÖNERİSİ (ÖNCELİKLİ)'
      : bus.inspection_status === 'WATCHLIST'
        ? 'ÖNLEYİCİ İZLEME'
        : 'NORMAL SEYİR';

  const detectorRowsHtml = detectors
    .map((d) => {
      const hit = bus.distinct_algorithms.includes(d.key);
      return `<tr>
        <td>${escapeHtml(d.shortTitle)}</td>
        <td>${escapeHtml(d.subtitle)}</td>
        <td style="font-weight:700;color:${hit ? '#be123c' : '#047857'}">${hit ? 'UYARI / SAPMA' : 'Normal'}</td>
      </tr>`;
    })
    .join('');

  const reasonsHtml =
    dossier.inspection_reasons_tr.length > 0
      ? dossier.inspection_reasons_tr
          .map((r) => `<li>${escapeHtml(humanizeInspectionReasonTR(r))}</li>`)
          .join('')
      : '<li>İncelenen dönemde istatistiksel sınır aşımı tespit edilmemiştir.</li>';

  const refuelsHtml = dossier.recent_refuels
    .slice(0, 10)
    .map(
      (tx) => `<tr>
        <td>${escapeHtml(tx.timestamp_label)}</td>
        <td>${escapeHtml(tx.location_name)}</td>
        <td>${escapeHtml(`${formatNumberTR(tx.volume, 1)} ${tx.unit}`)}</td>
        <td>${tx.odometer_km ? `${Math.round(tx.odometer_km).toLocaleString('tr-TR')} km` : '—'}</td>
        <td>${escapeHtml(tx.metric_label)}</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <title>Araç Denetim İş Emri - ${escapeHtml(bus.plate_number)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 28px; font-size: 12px; line-height: 1.45; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px; }
    .title { font-size: 18px; font-weight: 800; margin: 0; }
    .sub { color: #475569; font-size: 11px; margin-top: 3px; }
    .badge { padding: 4px 10px; border: 1px solid #334155; border-radius: 6px; font-weight: 700; font-size: 11px; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; background: #f8fafc; }
    .box-label { font-size: 10px; color: #64748b; text-transform: uppercase; }
    .box-val { font-size: 15px; font-weight: 800; margin-top: 3px; font-family: monospace; }
    h3 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin: 16px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; font-weight: 700; }
    .action-box { border: 1px solid #94a3b8; background: #f8fafc; border-radius: 8px; padding: 10px; margin-top: 10px; }
    .sig-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 28px; }
    .sig { border-top: 1px solid #64748b; padding-top: 6px; text-align: center; font-size: 11px; color: #334155; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <p class="title">ARAÇ TEKNİK MUAYENE VE YAKIT DENETİM İŞ EMRİ</p>
      <div class="sub">Plaka: <strong>${escapeHtml(bus.plate_number)}</strong> · ${escapeHtml(bus.brand)} ${escapeHtml(bus.model)} · Garaj: ${escapeHtml(bus.current_garage)} · Dönem: ${escapeHtml(activeRangeLabelTR)}</div>
    </div>
    <div class="badge">${escapeHtml(statusLabel)}</div>
  </div>

  <div class="grid">
    <div class="box">
      <div class="box-label">Toplam İkmal</div>
      <div class="box-val">${escapeHtml(`${formatNumberTR(bus.total_fuel_volume, 1)} ${bus.fuel_unit}`)} (${bus.tx_count} fiş)</div>
    </div>
    <div class="box">
      <div class="box-label">Birim Ölçüt / Verim</div>
      <div class="box-val">${
        bus.fuel_type === 'CNG' && bus.fuel_per_100km_operational !== null
          ? escapeHtml(`${formatNumberTR(bus.fuel_per_100km_operational, 1)} m³/100km`)
          : escapeHtml(`Ort. Δt: ${formatNumberTR(bus.avg_primary_metric, 1)} sa`)
      }</div>
    </div>
    <div class="box">
      <div class="box-label">Veri Güvenilirliği</div>
      <div class="box-val">%${formatNumberTR(bus.data_quality_score, 1)}</div>
    </div>
    <div class="box">
      <div class="box-label">Tutarsızlık & Fazla Yakıt</div>
      <div class="box-val">%${formatNumberTR(bus.consensus_score_pct, 0)} (+${formatNumberTR(bus.excess_fuel, 1)} ${escapeHtml(bus.fuel_unit)})</div>
    </div>
  </div>

  <h3>1. Çoklu Algoritma Denetim Sonuçları</h3>
  <table>
    <thead>
      <tr><th>Denetim Modeli</th><th>Kontrol Kapsamı</th><th>Sonuç</th></tr>
    </thead>
    <tbody>${detectorRowsHtml}</tbody>
  </table>

  <h3>2. Tespit Edilen Bulgular ve Önerilen Saha Müdahalesi</h3>
  <ul>${reasonsHtml}</ul>
  <div class="action-box"><strong>Önerilen Aksiyon:</strong> ${escapeHtml(bus.recommended_action_tr)}</div>
  <p style="font-size:10.5px;color:#475569;margin-top:8px;">Veri Kapsamı Notu: Bulgu ve skorlar yalnızca yakıt pompa fişleri ve (CNG araçlarda) kilometre sayacı verilerinden üretilmiştir.</p>

  ${
    refuelsHtml
      ? `<h3>4. Son İkmal Kayıtları (Örneklem)</h3>
  <table>
    <thead><tr><th>Tarih / Zaman</th><th>İstasyon / Garaj</th><th>Miktar</th><th>Sayaç</th><th>Hesaplanan Ölçüt</th></tr></thead>
    <tbody>${refuelsHtml}</tbody>
  </table>`
      : ''
  }

  <div class="sig-grid">
    <div class="sig">Analitik Denetim Birimi<br/><br/>İmza / Tarih</div>
    <div class="sig">Atölye / Mekanik Bakım Sorumlusu<br/><br/>İmza / Sonuç</div>
    <div class="sig">İşletme / Garaj Amirliği<br/><br/>Onay</div>
  </div>
</body>
</html>`;

  const printWin = window.open('', '_blank', 'width=920,height=760');
  if (!printWin) {
    window.print();
    return;
  }
  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();
  printWin.focus();
  setTimeout(() => {
    printWin.print();
  }, 150);
}

/**
 * Üst yönetim sunumu ve saha koordinasyonu için tek tıkla yazdırılabilir / PDF kaydedilebilir
 * Yönetici Karar Özeti ve Sürdürülebilirlik Raporu üretir.
 */
export function printExecutiveSummaryReport(params: {
  overview: OverviewKpi | undefined;
  intelligence: ExecutiveIntelligenceResponse;
  periodLabel: string;
  cngPrice: number;
  dieselPrice: number;
}): void {
  if (typeof window === 'undefined') return;
  const { overview, intelligence, periodLabel, cngPrice, dieselPrice } = params;
  const totalTx = (overview?.cng_transactions ?? 0) + (overview?.diesel_transactions ?? 0);
  const totalAnom = (overview?.cng_anomalies_count ?? 0) + (overview?.diesel_anomalies_count ?? 0);
  const totalRiskTL =
    (overview?.estimated_excess_cng_m3 ?? 0) * cngPrice +
    (overview?.estimated_excess_diesel_liters ?? 0) * dieselPrice;

  const attrRowsHtml = intelligence.action_attributions
    .slice(0, 15)
    .map(
      (a) => `
      <tr>
        <td><strong>${escapeHtml(a.plate_number)}</strong> (${escapeHtml(a.fuel_type)})</td>
        <td>${escapeHtml(a.garage_name)}</td>
        <td><strong>${escapeHtml(a.attribution_label_tr)}</strong></td>
        <td>${escapeHtml(a.recommended_unit_tr)}</td>
        <td style="text-align:right;">+${formatNumberTR(a.estimated_excess_fuel, 1)} ${escapeHtml(a.fuel_unit)}</td>
      </tr>`
    )
    .join('');

  const chronicRowsHtml = intelligence.chronic_peer_outliers
    .slice(0, 10)
    .map(
      (c) => `
      <tr>
        <td><strong>${escapeHtml(c.plate_number)}</strong></td>
        <td>${escapeHtml(c.cohort_label)}</td>
        <td style="text-align:right;">${formatNumberTR(c.cohort_median_metric, 1)} ${escapeHtml(c.metric_unit)}</td>
        <td style="text-align:right;"><strong>${formatNumberTR(c.vehicle_median_metric, 1)} ${escapeHtml(c.metric_unit)}</strong> (+%${formatNumberTR(c.excess_pct_over_peers, 0)})</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <title>Yönetici Karar ve Sürdürülebilirlik Raporu</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 24px; line-height: 1.45; }
    h1 { font-size: 18px; margin: 0 0 4px 0; }
    .sub { font-size: 12px; color: #475569; margin-bottom: 16px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; }
    .kpi-lbl { font-size: 11px; color: #475569; }
    .kpi-val { font-size: 16px; font-weight: 700; margin-top: 3px; }
    h2 { font-size: 13px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-top: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 8px; }
    th, td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
    th { background: #f8fafc; font-weight: 600; }
    .note { font-size: 10.5px; color: #475569; margin-top: 14px; }
  </style>
</head>
<body>
  <h1>Belediye Filo Yakıt Analizi — Yönetici Karar & Sürdürülebilirlik Özeti</h1>
  <div class="sub">İnceleme Dönemi: <strong>${escapeHtml(periodLabel)}</strong> · Kayıtlı Filo: ${formatIntegerTR(overview?.total_vehicles ?? 0)} Araç</div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-lbl">İncelenen İkmal Kaydı</div>
      <div class="kpi-val">${formatIntegerTR(totalTx)} fiş</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Saha İnceleme Sinyali</div>
      <div class="kpi-val">${formatIntegerTR(totalAnom)} (${formatIntegerTR(overview?.critical_anomalies_count ?? 0)} öncelikli)</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Tahmini Bütçe Etkisi</div>
      <div class="kpi-val">~${escapeHtml(formatCurrencyTR(totalRiskTL))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Önlenebilir Karbon Salımı</div>
      <div class="kpi-val">${formatNumberTR(intelligence.carbon_impact.total_co2e_tons, 2)} ton CO₂e</div>
    </div>
  </div>

  <h2>1. Birim Bazlı Öncelikli Görev Yönlendirme Listesi (Atölye vs. Hareket/İstasyon)</h2>
  <table>
    <thead>
      <tr><th>Plaka</th><th>Garaj</th><th>Teşhis Sınıfı</th><th>Yönlendirilen Birim</th><th style="text-align:right;">Tahmini Fark</th></tr>
    </thead>
    <tbody>${attrRowsHtml || '<tr><td colspan="5">Seçili dönemde yönlendirme kaydı bulunmuyor.</td></tr>'}</tbody>
  </table>

  ${
    chronicRowsHtml
      ? `<h2>2. Emsal Filo Ortalamasını Kronik Aşan Araçlar</h2>
  <table>
    <thead><tr><th>Plaka</th><th>Emsal Kohort</th><th style="text-align:right;">Emsal Ortalaması</th><th style="text-align:right;">Araç Değeri</th></tr></thead>
    <tbody>${chronicRowsHtml}</tbody>
  </table>`
      : ''
  }

  <p class="note">Not: Bu rapor kesin arıza veya usulsüzlük hükmü taşımaz; saha, vardiya ve atölye kontrollerini önceliklendirmek amacıyla istatistiksel olarak üretilmiştir. Emisyon hesabı IPCC 2006 / DEFRA Scope-1 katsayılarına dayanır.</p>
</body>
</html>`;

  const printWin = window.open('', '_blank', 'width=940,height=780');
  if (!printWin) {
    window.print();
    return;
  }
  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();
  printWin.focus();
  setTimeout(() => {
    printWin.print();
  }, 150);
}

/**
 * Genel Bakış ekranından A4 "Dönem Filo Yakıt Özeti" yazdırma penceresi açar.
 */
export function printFleetOverviewSheet(
  overview: OverviewKpi | undefined,
  periodLabel: string,
  cngPrice: number,
  dieselPrice: number,
  priorityRecords: AnomalyItem[]
): void {
  if (typeof window === 'undefined' || !overview) return;

  const totalTx = overview.cng_transactions + overview.diesel_transactions;
  const totalAnom = overview.cng_anomalies_count + overview.diesel_anomalies_count;
  const totalRiskTL =
    overview.estimated_excess_cng_m3 * cngPrice +
    overview.estimated_excess_diesel_liters * dieselPrice;

  const rowsHtml = priorityRecords
    .slice(0, 12)
    .map(
      (rec) => `<tr>
        <td><strong>${escapeHtml(rec.plate_number)}</strong></td>
        <td>${rec.engine_type === 'CNG' ? 'CNG' : 'Motorin'}</td>
        <td>${escapeHtml(rec.severity)}</td>
        <td>${escapeHtml(humanizeInspectionReasonTR(rec.explanation_tr))}</td>
        <td style="text-align:right;">+${formatNumberTR(rec.estimated_excess_fuel, 1)} ${
          rec.engine_type === 'CNG' ? 'm³' : 'L'
        }</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <title>Filo Yakıt Analizi - Özet Rapor</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 24px; line-height: 1.45; }
    h1 { font-size: 18px; margin: 0 0 4px 0; }
    .sub { font-size: 12px; color: #475569; margin-bottom: 16px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; background: #f8fafc; }
    .kpi-lbl { font-size: 11px; color: #475569; }
    .kpi-val { font-size: 16px; font-weight: 700; margin-top: 3px; }
    h2 { font-size: 13px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-top: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; }
    .note { font-size: 10.5px; color: #475569; margin-top: 14px; }
  </style>
</head>
<body>
  <h1>Belediye Filo Yakıt Analizi — Dönem Özet Raporu</h1>
  <div class="sub">Dönem: <strong>${escapeHtml(periodLabel)}</strong> · Filo: ${formatIntegerTR(overview.total_vehicles)} Otobüs (${formatIntegerTR(overview.cng_vehicles)} CNG, ${formatIntegerTR(overview.diesel_vehicles)} Motorin)</div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-lbl">İncelenen İkmal</div>
      <div class="kpi-val">${formatIntegerTR(totalTx)} fiş</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Veri Güvenilirliği</div>
      <div class="kpi-val">%${formatNumberTR(overview.avg_data_quality_score, 1)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Öncelikli Sinyaller</div>
      <div class="kpi-val">${formatIntegerTR(totalAnom)} (${formatIntegerTR(overview.critical_anomalies_count)} öncelikli)</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Tahmini Bütçe Etkisi</div>
      <div class="kpi-val">~${escapeHtml(formatCurrencyTR(totalRiskTL))}</div>
    </div>
  </div>

  <h2>Öncelikli İnceleme Önerilen Kayıtlar</h2>
  <table>
    <thead>
      <tr><th>Plaka</th><th>Yakıt</th><th>Öncelik</th><th>Bulgular</th><th style="text-align:right;">Tahmini Fark</th></tr>
    </thead>
    <tbody>${rowsHtml || '<tr><td colspan="5">Seçili dönemde öncelikli inceleme kaydı bulunmuyor.</td></tr>'}</tbody>
  </table>

  <p class="note">Not: Bulgular yalnızca yakıt dolum fişleri ve kilometre sayacı kayıtlarından üretilmiştir; saha ve atölye kontrol önceliği olarak kullanılmalıdır.</p>
</body>
</html>`;

  const printWin = window.open('', '_blank', 'width=940,height=780');
  if (!printWin) {
    window.print();
    return;
  }
  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();
  printWin.focus();
  setTimeout(() => {
    printWin.print();
  }, 150);
}
