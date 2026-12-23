import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Maximize2,
  MousePointerClick,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DieselTimelinePoint, SpcPoint } from '../api/types';
import {
  formatDateTR,
  formatIntegerTR,
  formatNumberTR,
  getAlgorithmTranslatorTR,
  humanizeInspectionReasonTR,
} from '../lib/formatters';
import { useTheme } from '../lib/ThemeContext';

/**
 * Her grafiğin hemen üstünde yer alan tek satırlık görsel okuma rehberi (Stephen Few & IBM Carbon standardı).
 * Yalnızca renge güvenmez; şekil, çizgi tipi ve sade Türkçe anlamı birlikte verir (WCAG 2.2 AA).
 */
export function ChartReadingGuideStrip({
  normalLabel,
  thresholdLabel,
  anomalyLabel,
}: {
  normalLabel: string;
  thresholdLabel: string;
  anomalyLabel: string;
}): React.ReactElement {
  return (
    <div
      data-testid="chart-reading-guide"
      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg surface-subtle text-[11px] text-[var(--text-secondary)]"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-3 h-2 rounded-sm bg-[var(--status-normal)] opacity-35 border border-[var(--status-normal)]"
          />
          <span>
            <strong className="text-[var(--text-primary)]">Normal Aralık:</strong> {normalLabel}
          </span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-4 border-t-2 border-dashed border-[var(--status-critical)]"
          />
          <span>
            <strong className="text-[var(--text-primary)]">Sınır Çizgisi:</strong> {thresholdLabel}
          </span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-2.5 h-2.5 rounded-full bg-[var(--status-critical)] ring-2 ring-[var(--status-critical)]/30"
          />
          <span>
            <strong className="text-[var(--text-primary)]">Kırmızı/Turuncu Vurgu:</strong>{' '}
            {anomalyLabel}
          </span>
        </span>
      </div>

      <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
        <MousePointerClick className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
        <span>Noktaya/çubuğa tıklayarak nedenini inceleyin</span>
      </span>
    </div>
  );
}

interface ChartZoomState {
  startIdx: number;
  endIdx: number;
  isZoomed: boolean;
  canZoomIn: boolean;
  canPanLeft: boolean;
  canPanRight: boolean;
  dragLowLocal: number | null;
  dragHighLocal: number | null;
  zoomIn: () => void;
  zoomOut: () => void;
  panLeft: () => void;
  panRight: () => void;
  resetZoom: () => void;
  centerOnIndex: (globalIdx: number) => void;
  beginDrag: (localIdx: number | null) => void;
  updateDrag: (localIdx: number | null) => void;
  commitDrag: () => boolean;
}

function useChartZoom(totalCount: number, selectedGlobalIdx: number): ChartZoomState {
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null);
  const [dragStartGlobal, setDragStartGlobal] = useState<number | null>(null);
  const [dragEndGlobal, setDragEndGlobal] = useState<number | null>(null);

  useEffect(() => {
    setZoomRange(null);
    setDragStartGlobal(null);
    setDragEndGlobal(null);
  }, [totalCount]);

  const startIdx = zoomRange ? Math.max(0, Math.min(zoomRange[0], totalCount - 1)) : 0;
  const endIdx = zoomRange
    ? Math.max(startIdx, Math.min(zoomRange[1], totalCount - 1))
    : Math.max(0, totalCount - 1);
  const span = Math.max(1, endIdx - startIdx + 1);
  const minSpan = Math.min(4, totalCount);
  const isZoomed = zoomRange !== null && (startIdx > 0 || endIdx < totalCount - 1);
  const canZoomIn = totalCount > 4 && span > minSpan;
  const canPanLeft = startIdx > 0;
  const canPanRight = endIdx < totalCount - 1;

  const zoomIn = useCallback(() => {
    if (totalCount <= 4) return;
    const nextSpan = Math.max(minSpan, Math.round(span * 0.65));
    if (nextSpan >= span) return;
    const anchor =
      selectedGlobalIdx >= startIdx && selectedGlobalIdx <= endIdx
        ? selectedGlobalIdx
        : Math.floor((startIdx + endIdx) / 2);
    let lo = Math.max(0, anchor - Math.floor(nextSpan / 2));
    let hi = lo + nextSpan - 1;
    if (hi >= totalCount) {
      hi = totalCount - 1;
      lo = Math.max(0, hi - nextSpan + 1);
    }
    setZoomRange([lo, hi]);
  }, [totalCount, minSpan, span, selectedGlobalIdx, startIdx, endIdx]);

  const zoomOut = useCallback(() => {
    if (!zoomRange) return;
    const nextSpan = Math.min(totalCount, Math.max(span + 2, Math.round(span * 1.5)));
    if (nextSpan >= totalCount) {
      setZoomRange(null);
      return;
    }
    const mid = Math.floor((startIdx + endIdx) / 2);
    let lo = Math.max(0, mid - Math.floor(nextSpan / 2));
    let hi = lo + nextSpan - 1;
    if (hi >= totalCount) {
      hi = totalCount - 1;
      lo = Math.max(0, hi - nextSpan + 1);
    }
    setZoomRange([lo, hi]);
  }, [zoomRange, totalCount, span, startIdx, endIdx]);

  const panLeft = useCallback(() => {
    if (startIdx <= 0) return;
    const step = Math.max(1, Math.round(span * 0.35));
    const lo = Math.max(0, startIdx - step);
    const hi = lo + span - 1;
    setZoomRange([lo, Math.min(totalCount - 1, hi)]);
  }, [startIdx, span, totalCount]);

  const panRight = useCallback(() => {
    if (endIdx >= totalCount - 1) return;
    const step = Math.max(1, Math.round(span * 0.35));
    const hi = Math.min(totalCount - 1, endIdx + step);
    const lo = Math.max(0, hi - span + 1);
    setZoomRange([lo, hi]);
  }, [endIdx, totalCount, span]);

  const resetZoom = useCallback(() => {
    setZoomRange(null);
    setDragStartGlobal(null);
    setDragEndGlobal(null);
  }, []);

  const centerOnIndex = useCallback(
    (globalIdx: number) => {
      if (!zoomRange) return;
      if (globalIdx >= startIdx && globalIdx <= endIdx) return;
      let lo = Math.max(0, globalIdx - Math.floor(span / 2));
      let hi = lo + span - 1;
      if (hi >= totalCount) {
        hi = totalCount - 1;
        lo = Math.max(0, hi - span + 1);
      }
      setZoomRange([lo, hi]);
    },
    [zoomRange, startIdx, endIdx, span, totalCount]
  );

  const beginDrag = useCallback(
    (localIdx: number | null) => {
      if (localIdx === null || localIdx < 0) return;
      const g = Math.min(totalCount - 1, startIdx + localIdx);
      setDragStartGlobal(g);
      setDragEndGlobal(g);
    },
    [totalCount, startIdx]
  );

  const updateDrag = useCallback(
    (localIdx: number | null) => {
      if (dragStartGlobal === null || localIdx === null || localIdx < 0) return;
      const g = Math.min(totalCount - 1, startIdx + localIdx);
      setDragEndGlobal(g);
    },
    [dragStartGlobal, totalCount, startIdx]
  );

  const commitDrag = useCallback((): boolean => {
    if (dragStartGlobal === null || dragEndGlobal === null) {
      setDragStartGlobal(null);
      setDragEndGlobal(null);
      return false;
    }
    const lo = Math.min(dragStartGlobal, dragEndGlobal);
    const hi = Math.max(dragStartGlobal, dragEndGlobal);
    setDragStartGlobal(null);
    setDragEndGlobal(null);
    if (hi - lo >= 2) {
      setZoomRange([lo, hi]);
      return true;
    }
    return false;
  }, [dragStartGlobal, dragEndGlobal]);

  let dragLowLocal: number | null = null;
  let dragHighLocal: number | null = null;
  if (dragStartGlobal !== null && dragEndGlobal !== null && dragStartGlobal !== dragEndGlobal) {
    dragLowLocal = Math.max(0, Math.min(dragStartGlobal, dragEndGlobal) - startIdx);
    dragHighLocal = Math.min(span - 1, Math.max(dragStartGlobal, dragEndGlobal) - startIdx);
  }

  return {
    startIdx,
    endIdx,
    isZoomed,
    canZoomIn,
    canPanLeft,
    canPanRight,
    dragLowLocal,
    dragHighLocal,
    zoomIn,
    zoomOut,
    panLeft,
    panRight,
    resetZoom,
    centerOnIndex,
    beginDrag,
    updateDrag,
    commitDrag,
  };
}

function ChartZoomToolbar({
  totalCount,
  zoom,
  riskyCount,
  onJumpRisk,
  allowExpand,
  onExpand,
}: {
  totalCount: number;
  zoom: ChartZoomState;
  riskyCount: number;
  onJumpRisk: (dir: -1 | 1) => void;
  allowExpand: boolean;
  onExpand: () => void;
}): React.ReactElement | null {
  if (totalCount === 0) return null;

  return (
    <div
      data-testid="chart-zoom-toolbar"
      className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg surface-subtle text-[11px]"
    >
      <span className="text-[var(--text-muted)] tabular-nums">
        {zoom.isZoomed ? (
          <>
            Gösterilen:{' '}
            <strong className="text-[var(--text-primary)] font-mono">
              {zoom.startIdx + 1}–{zoom.endIdx + 1}
            </strong>{' '}
            / {totalCount} kayıt
          </>
        ) : (
          'Yakınlaştırmak için grafikte alan sürükleyin veya + / - kullanın'
        )}
      </span>

      <div className="flex flex-wrap items-center gap-1.5">
        {riskyCount > 1 && (
          <div className="inline-flex items-center gap-0.5 mr-1">
            <button
              type="button"
              data-testid="chart-prev-risk-btn"
              onClick={() => onJumpRisk(-1)}
              title="Önceki riskli nokta"
              aria-label="Önceki riskli nokta"
              className="btn-secondary px-2 py-1 text-[11px]"
            >
              <ChevronLeft className="w-3 h-3" />
              <span>Risk</span>
            </button>
            <button
              type="button"
              data-testid="chart-next-risk-btn"
              onClick={() => onJumpRisk(1)}
              title="Sonraki riskli nokta"
              aria-label="Sonraki riskli nokta"
              className="btn-secondary px-2 py-1 text-[11px]"
            >
              <span>Risk</span>
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        )}

        {zoom.isZoomed && (
          <>
            <button
              type="button"
              data-testid="chart-pan-left-btn"
              disabled={!zoom.canPanLeft}
              onClick={zoom.panLeft}
              aria-label="Sola kaydır"
              title="Sola kaydır"
              className="btn-secondary px-2 py-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="chart-pan-right-btn"
              disabled={!zoom.canPanRight}
              onClick={zoom.panRight}
              aria-label="Sağa kaydır"
              title="Sağa kaydır"
              className="btn-secondary px-2 py-1"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        <button
          type="button"
          data-testid="chart-zoom-in-btn"
          disabled={!zoom.canZoomIn}
          onClick={zoom.zoomIn}
          aria-label="Grafiği yakınlaştır"
          title="Yakınlaştır"
          className="btn-secondary px-2 py-1"
        >
          <ZoomIn className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
        </button>

        <button
          type="button"
          data-testid="chart-zoom-out-btn"
          disabled={!zoom.isZoomed}
          onClick={zoom.zoomOut}
          aria-label="Grafiği uzaklaştır"
          title="Uzaklaştır"
          className="btn-secondary px-2 py-1"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>

        {zoom.isZoomed && (
          <button
            type="button"
            data-testid="chart-zoom-reset-btn"
            onClick={zoom.resetZoom}
            className="btn-secondary px-2 py-1 text-[11px]"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Tümü</span>
          </button>
        )}

        {allowExpand && (
          <button
            type="button"
            data-testid="chart-expand-btn"
            onClick={onExpand}
            aria-label="Grafiği büyüt"
            title="Tam genişlikte incele"
            className="btn-secondary px-2.5 py-1 text-[11px]"
          >
            <Maximize2 className="w-3 h-3 text-[var(--accent-ink)]" />
            <span>Büyüt</span>
          </button>
        )}
      </div>
    </div>
  );
}

export interface EnrichedCngChartPoint extends SpcPoint {
  dateLabel: string;
  isRisky: boolean;
  isCritical: boolean;
  effectiveCallout: string | null;
  effectivePlainWhy: string;
}

export function AnnotatedCngChart({
  points,
  baselineMean,
  spcUcl,
  cusumUcl,
  mode,
  heightClass = 'h-[272px]',
  showReadingGuide = true,
  allowExpand = true,
}: {
  points: SpcPoint[];
  baselineMean: number;
  spcUcl: number;
  cusumUcl: number;
  mode: 'volume' | 'consumption' | 'cusum';
  heightClass?: string;
  showReadingGuide?: boolean;
  allowExpand?: boolean;
}): React.ReactElement {
  const { chartPalette, isLight } = useTheme();
  const [selectedTxId, setSelectedTxId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);

  const enriched = useMemo<EnrichedCngChartPoint[]>(() => {
    return points.map((pt) => {
      const cons = pt.consumption_m3_per_100km;
      const breachedSpc = cons !== null && spcUcl > 0 && cons > spcUcl;
      const breachedCusum = pt.cusum_value !== null && cusumUcl > 0 && pt.cusum_value > cusumUcl;
      const hasBackendAnom = Boolean(pt.anomaly_severity);
      const isRisky = hasBackendAnom || breachedSpc || breachedCusum;
      const isCritical =
        pt.anomaly_severity === 'CRITICAL' ||
        (cons !== null && baselineMean > 0 && (cons - baselineMean) / baselineMean >= 0.32);

      const pctOver =
        cons !== null && baselineMean > 0
          ? Math.round(((cons - baselineMean) / baselineMean) * 100)
          : 0;

      let callout = pt.point_callout_tr ?? null;
      if (!callout && isRisky) {
        if (breachedSpc) {
          callout =
            pctOver > 0
              ? `Sınır Aşımı: Fazla Tüketim (+%${pctOver})`
              : 'Sınır Aşımı: Fazla Tüketim';
        } else if (breachedCusum) {
          callout = 'Biriken Fazla Tüketim';
        } else {
          callout = 'Olağan Dışı Dolum';
        }
      }

      let plainWhy = pt.plain_reason_tr ? humanizeInspectionReasonTR(pt.plain_reason_tr) : '';
      if (!plainWhy) {
        if (isRisky && cons !== null) {
          plainWhy = `Normalde 100 km'de ortalama ${formatNumberTR(baselineMean, 1)} m³ yakan araç, bu dolumda ${formatNumberTR(cons, 1)} m³ yaktı (${pctOver > 0 ? `+%${pctOver} fazla, ` : ''}üst sınır: ${formatNumberTR(spcUcl, 1)} m³).`;
        } else {
          plainWhy = `Olağan dolum: ${formatNumberTR(pt.volume_m3, 1)} m³ gaz alındı${pt.delta_km ? ` (${formatIntegerTR(pt.delta_km)} km yol)` : ''}. Tüketim aracın normal sınırları içindedir.`;
        }
      }

      return {
        ...pt,
        dateLabel: formatDateTR(pt.refuel_date, false),
        isRisky,
        isCritical,
        effectiveCallout: callout,
        effectivePlainWhy: plainWhy,
      };
    });
  }, [points, baselineMean, spcUcl, cusumUcl]);

  /* Varsayılan olarak en yüksek riskli noktayı alt açıklama kutusunda hazır göster */
  useEffect(() => {
    const riskyPts = enriched.filter((p) => p.isRisky);
    if (riskyPts.length > 0) {
      if (!selectedTxId || !enriched.some((p) => p.tx_id === selectedTxId)) {
        const top = [...riskyPts].sort(
          (a, b) => (b.consumption_m3_per_100km ?? 0) - (a.consumption_m3_per_100km ?? 0)
        )[0];
        setSelectedTxId(top?.tx_id ?? null);
      }
    } else {
      setSelectedTxId(null);
    }
  }, [enriched, selectedTxId]);

  const selectedGlobalIdx = useMemo(
    () => enriched.findIndex((p) => p.tx_id === selectedTxId),
    [enriched, selectedTxId]
  );

  const zoom = useChartZoom(enriched.length, selectedGlobalIdx);

  const visiblePoints = useMemo(
    () => enriched.slice(zoom.startIdx, zoom.endIdx + 1),
    [enriched, zoom.startIdx, zoom.endIdx]
  );

  const riskyIndices = useMemo(
    () => enriched.map((p, idx) => (p.isRisky ? idx : -1)).filter((idx) => idx >= 0),
    [enriched]
  );

  const handleJumpRisk = useCallback(
    (dir: -1 | 1) => {
      if (riskyIndices.length === 0) return;
      const curPos = riskyIndices.indexOf(selectedGlobalIdx);
      const nextPos = curPos < 0 ? 0 : (curPos + dir + riskyIndices.length) % riskyIndices.length;
      const nextIdx = riskyIndices[nextPos]!;
      const targetPt = enriched[nextIdx];
      if (targetPt) {
        setSelectedTxId(targetPt.tx_id);
        zoom.centerOnIndex(nextIdx);
      }
    },
    [riskyIndices, selectedGlobalIdx, enriched, zoom]
  );

  /* Görünür pencerede üst üste binmeyi önlemek için en belirgin en fazla 2 sınır aşımına etiket koy */
  const pinnedCallouts = useMemo(() => {
    const candidates = visiblePoints
      .map((pt, index) => ({ pt, index }))
      .filter(({ pt }) => pt.isRisky && pt.effectiveCallout);
    candidates.sort(
      (a, b) =>
        (b.pt.consumption_m3_per_100km ?? b.pt.volume_m3) -
        (a.pt.consumption_m3_per_100km ?? a.pt.volume_m3)
    );
    const chosen: EnrichedCngChartPoint[] = [];
    let lastIdx = -999;
    for (const item of candidates) {
      if (chosen.length >= 2) break;
      if (Math.abs(item.index - lastIdx) >= Math.max(2, Math.floor(visiblePoints.length / 6))) {
        chosen.push(item.pt);
        lastIdx = item.index;
      }
    }
    if (chosen.length === 0 && candidates[0]) {
      chosen.push(candidates[0].pt);
    }
    return chosen;
  }, [visiblePoints]);

  const activePoint = useMemo(
    () => enriched.find((p) => p.tx_id === selectedTxId) ?? null,
    [enriched, selectedTxId]
  );

  const maxYCons = useMemo(() => {
    const maxData = Math.max(
      spcUcl * 1.08,
      ...visiblePoints.map((p) => p.consumption_m3_per_100km ?? 0)
    );
    return Math.ceil(maxData + 2);
  }, [visiblePoints, spcUcl]);

  const maxYCusum = useMemo(() => {
    const maxData = Math.max(cusumUcl * 1.15, ...visiblePoints.map((p) => p.cusum_value ?? 0));
    return Math.ceil(maxData + 1);
  }, [visiblePoints, cusumUcl]);

  const dragX1 =
    zoom.dragLowLocal !== null ? visiblePoints[zoom.dragLowLocal]?.dateLabel : undefined;
  const dragX2 =
    zoom.dragHighLocal !== null ? visiblePoints[zoom.dragHighLocal]?.dateLabel : undefined;

  const criticalFill = isLight ? '#be123c' : '#fb7185';
  const warningFill = isLight ? '#d97706' : '#fbbf24';
  const safeBandFill = isLight ? 'rgba(15, 118, 110, 0.06)' : 'rgba(45, 212, 191, 0.07)';
  const breachBandFill = isLight ? 'rgba(225, 29, 72, 0.07)' : 'rgba(251, 113, 133, 0.10)';

  const handleChartMouseDown = (state: { activeTooltipIndex?: number } | null): void => {
    if (typeof state?.activeTooltipIndex === 'number') {
      zoom.beginDrag(state.activeTooltipIndex);
    }
  };

  const handleChartMouseMove = (state: { activeTooltipIndex?: number } | null): void => {
    if (typeof state?.activeTooltipIndex === 'number') {
      zoom.updateDrag(state.activeTooltipIndex);
    }
  };

  const handleChartMouseUp = (): void => {
    zoom.commitDrag();
  };

  return (
    <div className="space-y-3" data-testid={`annotated-cng-chart-${mode}`}>
      {showReadingGuide && (
        <ChartReadingGuideStrip
          normalLabel={
            mode === 'cusum'
              ? `Birikmiş farkın ${formatNumberTR(cusumUcl, 1)} eşiğinin altında kalması`
              : `Ort. ${formatNumberTR(baselineMean, 1)} m³/100 km çevresi`
          }
          thresholdLabel={
            mode === 'cusum'
              ? `Kalıcı Artış Sınırı (${formatNumberTR(cusumUcl, 1)})`
              : `Üst Sınır (${formatNumberTR(spcUcl, 1)} m³/100 km) = Üstü Fazla Tüketim`
          }
          anomalyLabel="Sınır aşımı / aşırı dolum yapılan günler"
        />
      )}

      <ChartZoomToolbar
        totalCount={enriched.length}
        zoom={zoom}
        riskyCount={riskyIndices.length}
        onJumpRisk={handleJumpRisk}
        allowExpand={allowExpand}
        onExpand={() => setExpanded(true)}
      />

      <div className={`${heightClass} w-full select-none`}>
        <ResponsiveContainer width="100%" height="100%">
          {mode === 'volume' ? (
            <ComposedChart
              data={visiblePoints}
              margin={{ top: 20, right: 34, left: 0, bottom: 4 }}
              onMouseDown={handleChartMouseDown}
              onMouseMove={handleChartMouseMove}
              onMouseUp={handleChartMouseUp}
              onClick={(state) => {
                const payload = state?.activePayload?.[0]?.payload as
                  EnrichedCngChartPoint | undefined;
                if (payload) setSelectedTxId(payload.tx_id);
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={chartPalette.grid} vertical={false} />
              <XAxis
                dataKey="dateLabel"
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                minTickGap={24}
              />
              <YAxis
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                unit=" m³"
                width={64}
              />
              {dragX1 && dragX2 && (
                <ReferenceArea
                  x1={dragX1}
                  x2={dragX2}
                  strokeOpacity={0.4}
                  fill="var(--accent-primary)"
                  fillOpacity={0.14}
                />
              )}
              <RechartsTooltip
                content={({ active, payload }) => {
                  const pt = payload?.[0]?.payload as EnrichedCngChartPoint | undefined;
                  if (!active || !pt) return null;
                  return (
                    <div className="surface-popover p-3 text-xs space-y-1.5 max-w-[260px]">
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-1">
                        <strong className="font-mono text-[var(--text-primary)]">
                          {pt.dateLabel}
                        </strong>
                        {pt.isRisky ? (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold badge-critical">
                            İnceleme Sinyali
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold badge-normal">
                            Normal
                          </span>
                        )}
                      </div>
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span className="text-[var(--text-secondary)]">Alınan Gaz:</span>
                        <strong className="font-mono text-[var(--text-primary)]">
                          {formatNumberTR(pt.volume_m3, 1)} m³
                        </strong>
                      </div>
                      {pt.consumption_m3_per_100km !== null && (
                        <div className="flex justify-between gap-3 tabular-nums">
                          <span className="text-[var(--text-secondary)]">100 km Tüketim:</span>
                          <strong className="font-mono text-[var(--text-primary)]">
                            {formatNumberTR(pt.consumption_m3_per_100km, 1)} m³/100 km
                          </strong>
                        </div>
                      )}
                      <p className="text-[11px] text-[var(--text-muted)] leading-snug pt-1 border-t border-[var(--border-subtle)]">
                        {pt.effectivePlainWhy}
                      </p>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', color: chartPalette.legendText }} />
              <Bar
                dataKey="volume_m3"
                name="Alınan Gaz (m³ — Kırmızı: Riskli Dolum)"
                fill={chartPalette.cngSeries}
                radius={[3, 3, 0, 0]}
                maxBarSize={26}
                cursor="pointer"
                isAnimationActive={false}
              >
                {visiblePoints.map((pt) => (
                  <Cell
                    key={pt.tx_id}
                    fill={
                      pt.isCritical
                        ? criticalFill
                        : pt.isRisky
                          ? warningFill
                          : chartPalette.cngSeries
                    }
                  />
                ))}
              </Bar>
              {pinnedCallouts.map((pt) => {
                const idx = visiblePoints.findIndex((p) => p.tx_id === pt.tx_id);
                const nearRight = idx >= visiblePoints.length - 2 && visiblePoints.length > 2;
                return (
                  <ReferenceDot
                    key={`pin-vol-${pt.tx_id}`}
                    x={pt.dateLabel}
                    y={pt.volume_m3}
                    r={4}
                    fill={criticalFill}
                    stroke="#ffffff"
                    strokeWidth={1.5}
                    label={{
                      value: pt.effectiveCallout ?? '',
                      position: 'top',
                      textAnchor: nearRight ? 'end' : 'middle',
                      dx: nearRight ? -4 : 0,
                      fill: criticalFill,
                      fontSize: 10,
                      fontWeight: 700,
                    }}
                  />
                );
              })}
            </ComposedChart>
          ) : mode === 'consumption' ? (
            <ComposedChart
              data={visiblePoints}
              margin={{ top: 20, right: 34, left: 0, bottom: 4 }}
              onMouseDown={handleChartMouseDown}
              onMouseMove={handleChartMouseMove}
              onMouseUp={handleChartMouseUp}
              onClick={(state) => {
                const payload = state?.activePayload?.[0]?.payload as
                  EnrichedCngChartPoint | undefined;
                if (payload) setSelectedTxId(payload.tx_id);
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={chartPalette.grid} vertical={false} />
              <XAxis
                dataKey="dateLabel"
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                minTickGap={24}
              />
              <YAxis
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                domain={[0, maxYCons]}
                width={58}
              />
              <ReferenceArea y1={0} y2={spcUcl} fill={safeBandFill} ifOverflow="extendDomain" />
              <ReferenceArea
                y1={spcUcl}
                y2={maxYCons}
                fill={breachBandFill}
                ifOverflow="extendDomain"
              />
              {dragX1 && dragX2 && (
                <ReferenceArea
                  x1={dragX1}
                  x2={dragX2}
                  strokeOpacity={0.4}
                  fill="var(--accent-primary)"
                  fillOpacity={0.14}
                />
              )}
              <ReferenceLine
                y={baselineMean}
                stroke={chartPalette.baselineRef}
                strokeDasharray="4 4"
                label={{
                  value: `Normal Ort: ${formatNumberTR(baselineMean, 1)}`,
                  fill: chartPalette.axis,
                  fontSize: 10,
                  position: 'insideBottomRight',
                }}
              />
              <ReferenceLine
                y={spcUcl}
                stroke={criticalFill}
                strokeDasharray="5 4"
                strokeWidth={1.5}
                label={{
                  value: `Üst Sınır (${formatNumberTR(spcUcl, 1)}) — Aşım = Fazla Tüketim`,
                  fill: criticalFill,
                  fontSize: 10,
                  fontWeight: 600,
                  position: 'insideTopRight',
                }}
              />
              <RechartsTooltip
                content={({ active, payload }) => {
                  const pt = payload?.[0]?.payload as EnrichedCngChartPoint | undefined;
                  if (!active || !pt) return null;
                  return (
                    <div className="surface-popover p-3 text-xs space-y-1.5 max-w-[270px]">
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-1">
                        <strong className="font-mono text-[var(--text-primary)]">
                          {pt.dateLabel}
                        </strong>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            pt.isRisky ? 'badge-critical' : 'badge-normal'
                          }`}
                        >
                          {pt.effectiveCallout ?? 'Normal Tüketim'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span className="text-[var(--text-secondary)]">Gerçekleşen:</span>
                        <strong className="font-mono text-[var(--text-primary)]">
                          {formatNumberTR(pt.consumption_m3_per_100km, 1)} m³/100 km
                        </strong>
                      </div>
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span className="text-[var(--text-secondary)]">Son Dolum Eğilimi:</span>
                        <span className="font-mono text-[var(--text-primary)]">
                          {formatNumberTR(pt.ewma_value, 1)} m³/100 km
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] leading-snug pt-1 border-t border-[var(--border-subtle)]">
                        {pt.effectivePlainWhy}
                      </p>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', color: chartPalette.legendText }} />
              <Line
                type="monotone"
                dataKey="consumption_m3_per_100km"
                name="Gerçekleşen Tüketim (m³/100 km)"
                stroke={chartPalette.cngSeries}
                strokeWidth={2}
                connectNulls
                isAnimationActive={false}
                dot={(dotProps) => {
                  const payload = dotProps.payload as EnrichedCngChartPoint | undefined;
                  if (!payload || dotProps.cx === undefined || dotProps.cy === undefined) {
                    return <g key={`empty-${dotProps.index}`} />;
                  }
                  if (payload.isRisky) {
                    return (
                      <circle
                        key={`dot-${payload.tx_id}`}
                        cx={dotProps.cx}
                        cy={dotProps.cy}
                        r={5.5}
                        fill={payload.isCritical ? criticalFill : warningFill}
                        stroke="#ffffff"
                        strokeWidth={1.8}
                        className="cursor-pointer"
                        onClick={() => setSelectedTxId(payload.tx_id)}
                      />
                    );
                  }
                  return (
                    <circle
                      key={`dot-${payload.tx_id}`}
                      cx={dotProps.cx}
                      cy={dotProps.cy}
                      r={2.5}
                      fill={chartPalette.cngSeries}
                    />
                  );
                }}
              />
              <Line
                type="monotone"
                dataKey="ewma_value"
                name="Son Dolumların Eğilimi (Kademeli Artış İzleyici)"
                stroke={chartPalette.cngSecondary}
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
              {pinnedCallouts
                .filter((pt) => pt.consumption_m3_per_100km !== null)
                .map((pt) => {
                  const idx = visiblePoints.findIndex((p) => p.tx_id === pt.tx_id);
                  const nearRight = idx >= visiblePoints.length - 2 && visiblePoints.length > 2;
                  return (
                    <ReferenceDot
                      key={`pin-cons-${pt.tx_id}`}
                      x={pt.dateLabel}
                      y={pt.consumption_m3_per_100km!}
                      r={6}
                      fill={criticalFill}
                      stroke="#ffffff"
                      strokeWidth={2}
                      label={{
                        value: pt.effectiveCallout ?? '',
                        position: 'top',
                        textAnchor: nearRight ? 'end' : 'middle',
                        dx: nearRight ? -4 : 0,
                        fill: criticalFill,
                        fontSize: 10,
                        fontWeight: 700,
                      }}
                    />
                  );
                })}
            </ComposedChart>
          ) : (
            <ComposedChart
              data={visiblePoints}
              margin={{ top: 20, right: 34, left: 0, bottom: 4 }}
              onMouseDown={handleChartMouseDown}
              onMouseMove={handleChartMouseMove}
              onMouseUp={handleChartMouseUp}
              onClick={(state) => {
                const payload = state?.activePayload?.[0]?.payload as
                  EnrichedCngChartPoint | undefined;
                if (payload) setSelectedTxId(payload.tx_id);
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={chartPalette.grid} vertical={false} />
              <XAxis
                dataKey="dateLabel"
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                minTickGap={24}
              />
              <YAxis
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                domain={[0, maxYCusum]}
                width={52}
              />
              <ReferenceArea y1={0} y2={cusumUcl} fill={safeBandFill} ifOverflow="extendDomain" />
              <ReferenceArea
                y1={cusumUcl}
                y2={maxYCusum}
                fill={breachBandFill}
                ifOverflow="extendDomain"
              />
              {dragX1 && dragX2 && (
                <ReferenceArea
                  x1={dragX1}
                  x2={dragX2}
                  strokeOpacity={0.4}
                  fill="var(--accent-primary)"
                  fillOpacity={0.14}
                />
              )}
              <ReferenceLine
                y={cusumUcl}
                stroke={criticalFill}
                strokeDasharray="5 4"
                strokeWidth={1.5}
                label={{
                  value: `Kalıcı Artış Sınırı (${formatNumberTR(cusumUcl, 1)})`,
                  fill: criticalFill,
                  fontSize: 10,
                  fontWeight: 600,
                  position: 'insideTopRight',
                }}
              />
              <RechartsTooltip
                contentStyle={{
                  backgroundColor: chartPalette.tooltipBg,
                  borderColor: chartPalette.tooltipBorder,
                  color: chartPalette.tooltipText,
                  borderRadius: '8px',
                  fontSize: '12px',
                }}
                formatter={(val: number) => [
                  formatNumberTR(val, 2),
                  'Birikmiş Fazla Yakıt Endeksi',
                ]}
                labelFormatter={(lbl) => `Tarih: ${String(lbl)}`}
              />
              <Legend wrapperStyle={{ fontSize: '11px', color: chartPalette.legendText }} />
              <Area
                type="monotone"
                dataKey="cusum_value"
                name="Biriken Fazla Yakıt Eğrisi (Sıfırın Üstünde Tırmanması = Kalıcı Fazla Sarfiyat)"
                stroke={chartPalette.cngSeries}
                fill={chartPalette.cngSeries}
                fillOpacity={0.18}
                strokeWidth={2.2}
                isAnimationActive={false}
              />
            </ComposedChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Grafik Altı Senkronize Açıklama Şeridi */}
      {activePoint && (
        <div
          data-testid="chart-synced-explanation"
          className={`rounded-lg p-3 text-xs flex flex-wrap items-start justify-between gap-3 ${
            activePoint.isRisky ? 'badge-critical' : 'surface-subtle text-[var(--text-secondary)]'
          }`}
        >
          <div className="space-y-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              {activePoint.isRisky ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--status-normal)]" />
              )}
              <span>
                Grafik Noktası ({activePoint.dateLabel}):{' '}
                {activePoint.effectiveCallout ?? 'Normal Seyir'}
              </span>
            </div>
            <p className="leading-relaxed">{activePoint.effectivePlainWhy}</p>
            {activePoint.triggered_rules && activePoint.triggered_rules.length > 0 && (
              <p className="text-[11px] opacity-90 pt-0.5">
                <strong>Grafikte Nasıl Yakalandı?</strong>{' '}
                {getAlgorithmTranslatorTR(activePoint.triggered_rules[0]!).chartHowToReadTR}
              </p>
            )}
          </div>
          <span className="font-mono text-[11px] font-semibold shrink-0">
            {formatNumberTR(activePoint.volume_m3, 1)} m³
            {activePoint.consumption_m3_per_100km !== null
              ? ` · ${formatNumberTR(activePoint.consumption_m3_per_100km, 1)} m³/100km`
              : ''}
          </span>
        </div>
      )}

      {/* Tam Genişlikte Büyütülmüş İnceleme Penceresi */}
      {allowExpand && (
        <Dialog.Root open={expanded} onOpenChange={setExpanded}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/65 animate-backdrop-in" />
            <Dialog.Content
              data-testid="chart-expanded-dialog"
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[95vw] max-w-6xl max-h-[92vh] overflow-y-auto surface-popover p-5 space-y-4 focus:outline-none"
            >
              <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
                <Dialog.Title className="text-sm font-bold text-[var(--text-primary)]">
                  CNG Grafik İncelemesi (Geniş Görünüm)
                </Dialog.Title>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    data-testid="chart-expand-close-btn"
                    aria-label="Kapat"
                    className="btn-secondary p-1.5"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </Dialog.Close>
              </div>
              <Dialog.Description className="sr-only">
                Seçili aracın CNG grafiğini yakınlaştırma ve kaydırma araçlarıyla geniş pencerede
                inceleyin.
              </Dialog.Description>
              <AnnotatedCngChart
                points={points}
                baselineMean={baselineMean}
                spcUcl={spcUcl}
                cusumUcl={cusumUcl}
                mode={mode}
                heightClass="h-[440px]"
                showReadingGuide={showReadingGuide}
                allowExpand={false}
              />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}

export interface EnrichedDieselChartPoint extends DieselTimelinePoint {
  dateLabel: string;
  isRapidBreach: boolean;
  isVolumeBreach: boolean;
  isRisky: boolean;
  isCritical: boolean;
  effectiveCallout: string | null;
  effectivePlainWhy: string;
}

export function AnnotatedDieselChart({
  points,
  medianLiters,
  minSafeIntervalHours,
  mode,
  heightClass = 'h-[272px]',
  showReadingGuide = true,
  allowExpand = true,
}: {
  points: DieselTimelinePoint[];
  medianLiters: number;
  minSafeIntervalHours: number;
  mode: 'volume' | 'interval';
  heightClass?: string;
  showReadingGuide?: boolean;
  allowExpand?: boolean;
}): React.ReactElement {
  const { chartPalette, isLight } = useTheme();
  const [selectedTxId, setSelectedTxId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);

  const enriched = useMemo<EnrichedDieselChartPoint[]>(() => {
    return points.map((pt) => {
      const dh = pt.delta_hours;
      const isRapidBreach =
        Boolean(pt.triggered_rules?.includes('POISSON_RAPID_REFUEL')) ||
        (dh !== null &&
          dh > 0.33 &&
          dh <= minSafeIntervalHours &&
          pt.volume_liters >= medianLiters * 0.65);
      const isOverfillRule = Boolean(pt.triggered_rules?.includes('TANK_CAPACITY_OVERFILL'));
      const isVolumeBreach =
        isOverfillRule || Boolean(pt.triggered_rules?.includes('STATION_EXCESS_VOLUME'));
      const hasBackendAnom = Boolean(pt.anomaly_severity);
      const isRisky = hasBackendAnom || isRapidBreach || isVolumeBreach || pt.is_night_refuel;
      const isCritical =
        pt.anomaly_severity === 'CRITICAL' ||
        isOverfillRule ||
        (isRapidBreach && (dh ?? 99) <= 4.5);

      let callout = pt.point_callout_tr ?? null;
      if (!callout && isRisky) {
        if (isOverfillRule) {
          callout = `Depo Kapasitesi Aşımı (${formatNumberTR(pt.volume_liters, 0)} L)`;
        } else if (isRapidBreach && dh !== null) {
          callout = `Kısa Süreli Alım (${formatNumberTR(dh, 1)} sa)`;
        } else if (isVolumeBreach) {
          callout = `Fazla Dolum (${formatNumberTR(pt.volume_liters, 0)} L)`;
        } else if (pt.is_night_refuel) {
          callout = 'Gece Alımı (00:00–05:00)';
        } else {
          callout = 'İnceleme Sinyali';
        }
      }

      let plainWhy = pt.plain_reason_tr ? humanizeInspectionReasonTR(pt.plain_reason_tr) : '';
      if (!plainWhy) {
        if (isOverfillRule) {
          plainWhy = `Tek fişte veya 60 dk içinde aracın kendi fiziksel depo kapasitesini aşan motorin kaydı saptandı (${formatNumberTR(pt.volume_liters, 1)} L).`;
        } else if (isRapidBreach && dh !== null) {
          plainWhy = `Önceki dolumdan yalnızca ${formatNumberTR(dh, 1)} saat sonra tekrar ${formatNumberTR(pt.volume_liters, 1)} L motorin alındı (güvenli alt sınır: ${formatNumberTR(minSafeIntervalHours, 0)} saat). Çift vardiya/ek sefer kontrolü gerekir.`;
        } else if (isVolumeBreach) {
          plainWhy = `Aracın olağan dolum düzeninin üzerinde tek seferde ${formatNumberTR(pt.volume_liters, 1)} L yakıt alındı.`;
        } else if (pt.is_night_refuel) {
          plainWhy = `Gece 00:00–05:00 sefer dışı saat kuşağında (${pt.short_label}) ${formatNumberTR(pt.volume_liters, 1)} L dolum yapıldı.`;
        } else {
          plainWhy = `Olağan dolum: ${pt.station_name} istasyonunda ${formatNumberTR(pt.volume_liters, 1)} L alındı.`;
        }
      }

      return {
        ...pt,
        dateLabel: pt.short_label || formatDateTR(pt.refuel_timestamp, true),
        isRapidBreach,
        isVolumeBreach,
        isRisky,
        isCritical,
        effectiveCallout: callout,
        effectivePlainWhy: plainWhy,
      };
    });
  }, [points, medianLiters, minSafeIntervalHours]);

  useEffect(() => {
    const riskyPts = enriched.filter((p) => p.isRisky);
    if (riskyPts.length > 0) {
      if (!selectedTxId || !enriched.some((p) => p.tx_id === selectedTxId)) {
        const top =
          riskyPts.find((p) => p.isCritical) ??
          riskyPts.find((p) => p.isRapidBreach) ??
          riskyPts[0];
        setSelectedTxId(top?.tx_id ?? null);
      }
    } else {
      setSelectedTxId(null);
    }
  }, [enriched, selectedTxId]);

  const selectedGlobalIdx = useMemo(
    () => enriched.findIndex((p) => p.tx_id === selectedTxId),
    [enriched, selectedTxId]
  );

  const zoom = useChartZoom(enriched.length, selectedGlobalIdx);

  const visiblePoints = useMemo(
    () => enriched.slice(zoom.startIdx, zoom.endIdx + 1),
    [enriched, zoom.startIdx, zoom.endIdx]
  );

  const riskyIndices = useMemo(
    () => enriched.map((p, idx) => (p.isRisky ? idx : -1)).filter((idx) => idx >= 0),
    [enriched]
  );

  const handleJumpRisk = useCallback(
    (dir: -1 | 1) => {
      if (riskyIndices.length === 0) return;
      const curPos = riskyIndices.indexOf(selectedGlobalIdx);
      const nextPos = curPos < 0 ? 0 : (curPos + dir + riskyIndices.length) % riskyIndices.length;
      const nextIdx = riskyIndices[nextPos]!;
      const targetPt = enriched[nextIdx];
      if (targetPt) {
        setSelectedTxId(targetPt.tx_id);
        zoom.centerOnIndex(nextIdx);
      }
    },
    [riskyIndices, selectedGlobalIdx, enriched, zoom]
  );

  const pinnedCallouts = useMemo(() => {
    const candidates = visiblePoints
      .map((pt, index) => ({ pt, index }))
      .filter(({ pt }) => pt.isRisky && pt.effectiveCallout);
    candidates.sort((a, b) => Number(b.pt.isCritical) - Number(a.pt.isCritical));
    const chosen: EnrichedDieselChartPoint[] = [];
    let lastIdx = -999;
    for (const item of candidates) {
      if (chosen.length >= 2) break;
      if (Math.abs(item.index - lastIdx) >= Math.max(2, Math.floor(visiblePoints.length / 6))) {
        chosen.push(item.pt);
        lastIdx = item.index;
      }
    }
    if (chosen.length === 0 && candidates[0]) {
      chosen.push(candidates[0].pt);
    }
    return chosen;
  }, [visiblePoints]);

  const activePoint = useMemo(
    () => enriched.find((p) => p.tx_id === selectedTxId) ?? null,
    [enriched, selectedTxId]
  );

  const dragX1 =
    zoom.dragLowLocal !== null ? visiblePoints[zoom.dragLowLocal]?.dateLabel : undefined;
  const dragX2 =
    zoom.dragHighLocal !== null ? visiblePoints[zoom.dragHighLocal]?.dateLabel : undefined;

  const criticalFill = isLight ? '#be123c' : '#fb7185';
  const warningFill = isLight ? '#d97706' : '#fbbf24';
  const normalIntervalFill = isLight ? '#0f766e' : '#2dd4bf';
  const dangerZoneFill = isLight ? 'rgba(225, 29, 72, 0.08)' : 'rgba(251, 113, 133, 0.12)';

  const handleChartMouseDown = (state: { activeTooltipIndex?: number } | null): void => {
    if (typeof state?.activeTooltipIndex === 'number') {
      zoom.beginDrag(state.activeTooltipIndex);
    }
  };

  const handleChartMouseMove = (state: { activeTooltipIndex?: number } | null): void => {
    if (typeof state?.activeTooltipIndex === 'number') {
      zoom.updateDrag(state.activeTooltipIndex);
    }
  };

  const handleChartMouseUp = (): void => {
    zoom.commitDrag();
  };

  return (
    <div className="space-y-3" data-testid={`annotated-diesel-chart-${mode}`}>
      {showReadingGuide && (
        <ChartReadingGuideStrip
          normalLabel={
            mode === 'interval'
              ? `${formatNumberTR(minSafeIntervalHours, 0)} saatten uzun normal sefer aralığı (Yeşil çubuk)`
              : `Normal dolum medyanı ~${formatNumberTR(medianLiters, 0)} L çevresi`
          }
          thresholdLabel={
            mode === 'interval'
              ? `${formatNumberTR(minSafeIntervalHours, 0)} saatin altı = Kısa Süreli Erken Dolum`
              : `Emsal üstü tek dolum veya gece 00:00–05:00`
          }
          anomalyLabel="Kısa süreli tekrar alım / yüksek hacim / gece dolumu"
        />
      )}

      <ChartZoomToolbar
        totalCount={enriched.length}
        zoom={zoom}
        riskyCount={riskyIndices.length}
        onJumpRisk={handleJumpRisk}
        allowExpand={allowExpand}
        onExpand={() => setExpanded(true)}
      />

      <div className={`${heightClass} w-full select-none`}>
        <ResponsiveContainer width="100%" height="100%">
          {mode === 'volume' ? (
            <ComposedChart
              data={visiblePoints}
              margin={{ top: 20, right: 34, left: 0, bottom: 4 }}
              onMouseDown={handleChartMouseDown}
              onMouseMove={handleChartMouseMove}
              onMouseUp={handleChartMouseUp}
              onClick={(state) => {
                const payload = state?.activePayload?.[0]?.payload as
                  EnrichedDieselChartPoint | undefined;
                if (payload) setSelectedTxId(payload.tx_id);
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={chartPalette.grid} vertical={false} />
              <XAxis
                dataKey="dateLabel"
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                minTickGap={24}
              />
              <YAxis
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                unit=" L"
                width={62}
              />
              {dragX1 && dragX2 && (
                <ReferenceArea
                  x1={dragX1}
                  x2={dragX2}
                  strokeOpacity={0.4}
                  fill="var(--accent-primary)"
                  fillOpacity={0.14}
                />
              )}
              <ReferenceLine
                y={medianLiters}
                stroke={chartPalette.baselineRef}
                strokeDasharray="4 4"
                label={{
                  value: `Normal Dolum: ${formatNumberTR(medianLiters, 0)} L`,
                  fill: chartPalette.axis,
                  fontSize: 10,
                  position: 'insideTopRight',
                }}
              />
              <RechartsTooltip
                content={({ active, payload }) => {
                  const pt = payload?.[0]?.payload as EnrichedDieselChartPoint | undefined;
                  if (!active || !pt) return null;
                  return (
                    <div className="surface-popover p-3 text-xs space-y-1.5 max-w-[270px]">
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-1">
                        <strong className="font-mono text-[var(--text-primary)]">
                          {pt.dateLabel}
                        </strong>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            pt.isRisky ? 'badge-critical' : 'badge-normal'
                          }`}
                        >
                          {pt.effectiveCallout ?? 'Normal Dolum'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span className="text-[var(--text-secondary)]">İstasyon:</span>
                        <span className="font-medium text-[var(--text-primary)] truncate max-w-[140px]">
                          {pt.station_name}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span className="text-[var(--text-secondary)]">Alınan Motorin:</span>
                        <strong className="font-mono text-[var(--text-primary)]">
                          {formatNumberTR(pt.volume_liters, 1)} L
                        </strong>
                      </div>
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span className="text-[var(--text-secondary)]">Önceki Alımdan Süre:</span>
                        <span className="font-mono text-[var(--text-primary)]">
                          {pt.delta_hours !== null
                            ? `${formatNumberTR(pt.delta_hours, 1)} saat`
                            : 'İlk Kayıt'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] leading-snug pt-1 border-t border-[var(--border-subtle)]">
                        {pt.effectivePlainWhy}
                      </p>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', color: chartPalette.legendText }} />
              <Bar
                dataKey="volume_liters"
                name="Dolum Hacmi (L — Kırmızı: Kısa Süreli / Fazla / Gece Alımı)"
                fill={chartPalette.dieselSeries}
                radius={[3, 3, 0, 0]}
                maxBarSize={26}
                cursor="pointer"
                isAnimationActive={false}
              >
                {visiblePoints.map((pt) => (
                  <Cell
                    key={pt.tx_id}
                    fill={
                      pt.isCritical || pt.isRapidBreach || pt.isVolumeBreach
                        ? criticalFill
                        : pt.isRisky
                          ? warningFill
                          : chartPalette.dieselSeries
                    }
                  />
                ))}
              </Bar>
              <Line
                type="monotone"
                dataKey="ewma_liters"
                name="Ortalama Alım Eğilimi (L)"
                stroke={chartPalette.dieselSecondary}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              {pinnedCallouts.map((pt) => {
                const idx = visiblePoints.findIndex((p) => p.tx_id === pt.tx_id);
                const nearRight = idx >= visiblePoints.length - 2 && visiblePoints.length > 2;
                return (
                  <ReferenceDot
                    key={`pin-dvol-${pt.tx_id}`}
                    x={pt.dateLabel}
                    y={pt.volume_liters}
                    r={4.5}
                    fill={criticalFill}
                    stroke="#ffffff"
                    strokeWidth={1.5}
                    label={{
                      value: pt.effectiveCallout ?? '',
                      position: 'top',
                      textAnchor: nearRight ? 'end' : 'middle',
                      dx: nearRight ? -4 : 0,
                      fill: criticalFill,
                      fontSize: 10,
                      fontWeight: 700,
                    }}
                  />
                );
              })}
            </ComposedChart>
          ) : (
            <ComposedChart
              data={visiblePoints}
              margin={{ top: 20, right: 34, left: 0, bottom: 4 }}
              onMouseDown={handleChartMouseDown}
              onMouseMove={handleChartMouseMove}
              onMouseUp={handleChartMouseUp}
              onClick={(state) => {
                const payload = state?.activePayload?.[0]?.payload as
                  EnrichedDieselChartPoint | undefined;
                if (payload) setSelectedTxId(payload.tx_id);
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={chartPalette.grid} vertical={false} />
              <XAxis
                dataKey="dateLabel"
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                minTickGap={24}
              />
              <YAxis
                tick={{ fill: chartPalette.axis, fontSize: 11 }}
                stroke={chartPalette.grid}
                unit=" sa"
                width={58}
              />
              <ReferenceArea
                y1={0}
                y2={minSafeIntervalHours}
                fill={dangerZoneFill}
                ifOverflow="extendDomain"
              />
              {dragX1 && dragX2 && (
                <ReferenceArea
                  x1={dragX1}
                  x2={dragX2}
                  strokeOpacity={0.4}
                  fill="var(--accent-primary)"
                  fillOpacity={0.14}
                />
              )}
              <ReferenceLine
                y={minSafeIntervalHours}
                stroke={criticalFill}
                strokeDasharray="5 4"
                strokeWidth={1.5}
                label={{
                  value: `Güvenli Alt Sınır (${formatNumberTR(minSafeIntervalHours, 0)} sa) — Altı = Kısa Süreli Alım`,
                  fill: criticalFill,
                  fontSize: 10,
                  fontWeight: 600,
                  position: 'insideTopRight',
                }}
              />
              <RechartsTooltip
                content={({ active, payload }) => {
                  const pt = payload?.[0]?.payload as EnrichedDieselChartPoint | undefined;
                  if (!active || !pt) return null;
                  return (
                    <div className="surface-popover p-3 text-xs space-y-1.5 max-w-[270px]">
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-1">
                        <strong className="font-mono text-[var(--text-primary)]">
                          {pt.dateLabel}
                        </strong>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            pt.isRisky ? 'badge-critical' : 'badge-normal'
                          }`}
                        >
                          {pt.effectiveCallout ?? 'Normal Süre'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span className="text-[var(--text-secondary)]">Dolum Aralığı:</span>
                        <strong className="font-mono text-[var(--text-primary)]">
                          {pt.delta_hours !== null
                            ? `${formatNumberTR(pt.delta_hours, 1)} saat`
                            : 'İlk Kayıt'}
                        </strong>
                      </div>
                      <div className="flex justify-between gap-3 tabular-nums">
                        <span className="text-[var(--text-secondary)]">Alınan Motorin:</span>
                        <strong className="font-mono text-[var(--text-primary)]">
                          {formatNumberTR(pt.volume_liters, 1)} L
                        </strong>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] leading-snug pt-1 border-t border-[var(--border-subtle)]">
                        {pt.effectivePlainWhy}
                      </p>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', color: chartPalette.legendText }} />
              <Bar
                dataKey="delta_hours"
                name="Önceki Dolumdan Geçen Süre (Saat — Kısa Kırmızı Çubuk: Erken Tekrar Dolum)"
                fill={normalIntervalFill}
                radius={[3, 3, 0, 0]}
                maxBarSize={26}
                cursor="pointer"
                isAnimationActive={false}
              >
                {visiblePoints.map((pt) => (
                  <Cell
                    key={pt.tx_id}
                    fill={
                      pt.isRapidBreach || pt.isCritical
                        ? criticalFill
                        : pt.is_night_refuel || pt.isRisky
                          ? warningFill
                          : normalIntervalFill
                    }
                  />
                ))}
              </Bar>
            </ComposedChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Grafik Altı Senkronize Açıklama Kutusu */}
      {activePoint && (
        <div
          data-testid="chart-synced-explanation"
          className={`rounded-lg p-3 text-xs flex flex-wrap items-start justify-between gap-3 ${
            activePoint.isRisky ? 'badge-critical' : 'surface-subtle text-[var(--text-secondary)]'
          }`}
        >
          <div className="space-y-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              {activePoint.isRisky ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Info className="w-3.5 h-3.5 shrink-0 text-[var(--accent-ink)]" />
              )}
              <span>
                Grafik Noktası ({activePoint.dateLabel} · {activePoint.station_name}):{' '}
                {activePoint.effectiveCallout ?? 'Normal Dolum'}
              </span>
            </div>
            <p className="leading-relaxed">{activePoint.effectivePlainWhy}</p>
            {activePoint.triggered_rules && activePoint.triggered_rules.length > 0 && (
              <p className="text-[11px] opacity-90 pt-0.5">
                <strong>Grafikte Nasıl Yakalandı?</strong>{' '}
                {getAlgorithmTranslatorTR(activePoint.triggered_rules[0]!).chartHowToReadTR}
              </p>
            )}
          </div>
          <span className="font-mono text-[11px] font-semibold shrink-0">
            {formatNumberTR(activePoint.volume_liters, 1)} L
            {activePoint.delta_hours !== null
              ? ` · ${formatNumberTR(activePoint.delta_hours, 1)} saat sonra`
              : ''}
          </span>
        </div>
      )}

      {/* Tam Genişlikte Büyütülmüş İnceleme Penceresi */}
      {allowExpand && (
        <Dialog.Root open={expanded} onOpenChange={setExpanded}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/65 animate-backdrop-in" />
            <Dialog.Content
              data-testid="chart-expanded-dialog"
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[95vw] max-w-6xl max-h-[92vh] overflow-y-auto surface-popover p-5 space-y-4 focus:outline-none"
            >
              <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
                <Dialog.Title className="text-sm font-bold text-[var(--text-primary)]">
                  Motorin Grafik İncelemesi (Geniş Görünüm)
                </Dialog.Title>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    data-testid="chart-expand-close-btn"
                    aria-label="Kapat"
                    className="btn-secondary p-1.5"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </Dialog.Close>
              </div>
              <Dialog.Description className="sr-only">
                Seçili aracın motorin dolum grafiğini yakınlaştırma ve kaydırma araçlarıyla geniş
                pencerede inceleyin.
              </Dialog.Description>
              <AnnotatedDieselChart
                points={points}
                medianLiters={medianLiters}
                minSafeIntervalHours={minSafeIntervalHours}
                mode={mode}
                heightClass="h-[440px]"
                showReadingGuide={showReadingGuide}
                allowExpand={false}
              />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
