import React, { useEffect, useRef, useState } from 'react';

interface AnimatedNumberProps {
  value: number;
  formatter?: (val: number) => string;
  durationMs?: number;
  className?: string;
}

/**
 * KPI kartlarında ve fiyat simülatöründe değer değiştiğinde yumuşak (easeOutExpo)
 * geçişle sayarak güncellenen performanslı sayı bileşeni.
 */
export function AnimatedNumber({
  value,
  formatter = (v) => Math.round(v).toLocaleString('tr-TR'),
  durationMs = 420,
  className,
}: AnimatedNumberProps): React.ReactElement {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const prevRef = useRef<number>(safeTarget);

  useEffect(() => {
    const startVal = prevRef.current;
    const delta = safeTarget - startVal;
    if (Math.abs(delta) < 1e-6 || durationMs <= 0) {
      setDisplayValue(safeTarget);
      prevRef.current = safeTarget;
      return;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setDisplayValue(safeTarget);
      prevRef.current = safeTarget;
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number): void => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // easeOutExpo
      const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      const current = startVal + delta * eased;
      setDisplayValue(current);

      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setDisplayValue(safeTarget);
        prevRef.current = safeTarget;
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      prevRef.current = safeTarget;
    };
  }, [safeTarget, durationMs]);

  return (
    <span data-testid="animated-number" data-target={safeTarget} className={className}>
      {formatter(displayValue)}
    </span>
  );
}

interface ChartSkeletonProps {
  heightClass?: string;
  label?: string;
}

const SKELETON_BAR_HEIGHTS = [38, 64, 52, 82, 46, 74, 90, 58, 70, 44, 78, 62];

/**
 * Grafik verisi yüklenirken düz metin yerine gösterilen parlayan (shimmer) grafik iskeleti.
 */
export function ChartSkeleton({
  heightClass = 'h-[260px]',
  label = 'Analitik grafik serisi hazırlanıyor...',
}: ChartSkeletonProps): React.ReactElement {
  return (
    <div
      role="status"
      aria-label={label}
      data-testid="chart-skeleton"
      className={`w-full ${heightClass} rounded-xl border border-slate-800/70 bg-slate-950/50 p-5 flex flex-col justify-between`}
    >
      <div className="flex items-center justify-between">
        <div className="h-3 w-40 rounded-md animate-shimmer" />
        <div className="h-3 w-20 rounded-md animate-shimmer" />
      </div>
      <div className="flex-1 flex items-end gap-2.5 pt-6 pb-2">
        {SKELETON_BAR_HEIGHTS.map((h, idx) => (
          <div
            key={idx}
            style={{ height: `${h}%` }}
            className="flex-1 rounded-t-md animate-shimmer opacity-75"
          />
        ))}
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
}

/**
 * Çekmece veya kart verisi yüklenirken kullanılan modern parlayan kart iskeleti.
 */
export function DossierSkeleton(): React.ReactElement {
  return (
    <div
      role="status"
      aria-label="360 derece araç karnesi yükleniyor"
      data-testid="dossier-skeleton"
      className="space-y-6 animate-scene-in"
    >
      <div className="space-y-2.5 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="h-7 w-36 rounded-lg animate-shimmer" />
          <div className="h-5 w-24 rounded-full animate-shimmer" />
        </div>
        <div className="h-3.5 w-64 rounded-md animate-shimmer" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((n) => (
          <div
            key={n}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-2"
          >
            <div className="h-2.5 w-20 rounded animate-shimmer" />
            <div className="h-5 w-24 rounded animate-shimmer" />
          </div>
        ))}
      </div>
      <ChartSkeleton heightClass="h-[210px]" />
    </div>
  );
}
