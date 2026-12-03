import React, { useCallback, useEffect, useRef, useState } from 'react';

interface StartupSplashOverlayProps {
  open: boolean;
  onFinish: () => void;
  /** Test veya kare doğrulaması için belirli bir milisaniyede dondurma (opsiyonel) */
  freezeAtMs?: number;
}

interface PassingStreetLamp {
  x: number;
  speed: number;
  warmth: string;
}

export const SPLASH_TOTAL_DURATION_MS = 7800;
const FADE_OUT_START_MS = 7100;

// 2 Sahneli Saf Stüdyo Açılış Zaman Çizelgesi (ms)
// Sahne 1 (0.00s - 3.65s): Makro Stüdyo Kayar LED Farlar & Doğal Ön Aydınlanma
const KAYAR_FAR_START_MS = 350;
const KAYAR_FAR_OUTER_MS = 1750;
const PROJECTOR_BLOOM_END_MS = 2400;
const FOREHEAD_SIGN_REVEAL_MS = 2250;
const FRONT_LIT_START_MS = 2450;
const FRONT_LIT_END_MS = 3400;

// Siyah Stüdyo Dip Kesimi (3.40s -> 3.65s -> 3.90s, sıfır blur / sıfır flaş)
const DIP_OUT_START_MS = 3400;
const DIP_MID_MS = 3650;
const DIP_IN_END_MS = 3900;

// Sahne 2 (3.65s - 7.80s): Doğrudan Yan Görünüm -> Akıcı Sürüş
const DRIVE_START_MS = 4350;

export type SplashSceneTag =
  'front-kayar-far' | 'front-sharp' | 'front-lit' | 'side-lit' | 'side-driving';

function clamp01(val: number): number {
  if (val <= 0) return 0;
  if (val >= 1) return 1;
  return val;
}

function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export function getSplashSceneTag(tMs: number): SplashSceneTag {
  if (tMs < KAYAR_FAR_OUTER_MS) return 'front-kayar-far';
  if (tMs < FRONT_LIT_START_MS) return 'front-sharp';
  if (tMs < DIP_MID_MS) return 'front-lit';
  if (tMs < DRIVE_START_MS) return 'side-lit';
  return 'side-driving';
}

function drawFeatheredMirroredBand(
  mainCtx: CanvasRenderingContext2D,
  offscreen: HTMLCanvasElement,
  img: HTMLImageElement,
  cw: number,
  ch: number,
  bandStartYNorm: number,
  bandEndYNorm: number,
  featherNorm: number,
  featherFromTransparentToOpaque: boolean,
  scrollCycles: number,
  globalAlpha: number
): void {
  const sy = img.naturalHeight * bandStartYNorm;
  const sh = img.naturalHeight * (bandEndYNorm - bandStartYNorm);
  const dy = ch * bandStartYNorm;
  const dh = Math.max(1, ch * (bandEndYNorm - bandStartYNorm));

  const offW = Math.max(1, Math.round(cw));
  const offH = Math.max(1, Math.round(dh));
  if (offscreen.width !== offW || offscreen.height !== offH) {
    offscreen.width = offW;
    offscreen.height = offH;
  }
  const oCtx = offscreen.getContext('2d');
  if (!oCtx) return;

  oCtx.clearRect(0, 0, offW, offH);
  oCtx.globalCompositeOperation = 'source-over';
  const period = cw * 2;
  const scrollPx = (scrollCycles * cw) % period;

  for (let tileIdx = -1; tileIdx <= 2; tileIdx++) {
    const tileX = tileIdx * cw - scrollPx;
    const isMirrored = Math.abs(tileIdx) % 2 === 1;
    oCtx.save();
    if (isMirrored) {
      oCtx.translate(tileX + cw, 0);
      oCtx.scale(-1, 1);
      oCtx.drawImage(img, 0, sy, img.naturalWidth, sh, 0, 0, cw + 1, dh);
    } else {
      oCtx.drawImage(img, 0, sy, img.naturalWidth, sh, tileX, 0, cw + 1, dh);
    }
    oCtx.restore();
  }

  const fPx = Math.max(1, Math.min(offH, Math.round(ch * featherNorm)));
  oCtx.globalCompositeOperation = 'destination-in';
  if (featherFromTransparentToOpaque) {
    const grad = oCtx.createLinearGradient(0, 0, 0, fPx);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 1)');
    oCtx.fillStyle = grad;
    oCtx.fillRect(0, 0, offW, fPx);
    oCtx.fillStyle = 'rgba(0, 0, 0, 1)';
    oCtx.fillRect(0, fPx, offW, offH - fPx);
  } else {
    const solidH = Math.max(0, offH - fPx);
    oCtx.fillStyle = 'rgba(0, 0, 0, 1)';
    oCtx.fillRect(0, 0, offW, solidH);
    const grad = oCtx.createLinearGradient(0, solidH, 0, offH);
    grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    oCtx.fillStyle = grad;
    oCtx.fillRect(0, solidH, offW, fPx);
  }

  mainCtx.save();
  mainCtx.globalAlpha = globalAlpha;
  mainCtx.drawImage(offscreen, 0, dy, cw, dh);
  mainCtx.restore();
}

export function StartupSplashOverlay({
  open,
  onFinish,
  freezeAtMs,
}: StartupSplashOverlayProps): React.ReactElement | null {
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  const [elapsedMs, setElapsedMs] = useState<number>(freezeAtMs ?? 0);
  const [assetsReady, setAssetsReady] = useState<boolean>(freezeAtMs !== undefined || isJsdom);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drivingImgRef = useRef<HTMLImageElement | null>(null);
  const roadOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const skyOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const starterAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioPlayedRef = useRef<boolean>(false);
  const elapsedRef = useRef<number>(freezeAtMs ?? 0);
  const doneRef = useRef<boolean>(false);

  const completeOnce = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onFinish();
  }, [onFinish]);

  const tryPlayStarter = useCallback(() => {
    const audio = starterAudioRef.current;
    if (!audio || audioPlayedRef.current || freezeAtMs !== undefined || isJsdom) return;
    const promise = audio.play();
    if (promise && typeof promise.then === 'function') {
      promise
        .then(() => {
          audioPlayedRef.current = true;
        })
        .catch(() => {
          // Tarayıcı otomatik oynatmayı engellerse ilk tıklamada tetiklenir
        });
    } else {
      audioPlayedRef.current = true;
    }
  }, [freezeAtMs, isJsdom]);

  useEffect(() => {
    if (open) {
      doneRef.current = false;
      audioPlayedRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    if (freezeAtMs !== undefined) {
      elapsedRef.current = freezeAtMs;
      setElapsedMs(freezeAtMs);
      setAssetsReady(true);
    }
  }, [freezeAtMs]);

  // 4 temel Konya Red MAN görselinin ön yüklemesi
  useEffect(() => {
    if (!open || typeof Image === 'undefined') return;
    if (isJsdom) {
      setAssetsReady(true);
      return;
    }

    const srcs = [
      './splash/man-front-dark.jpg',
      './splash/man-front-lit.jpg',
      './splash/man-side-stationary.jpg',
      './splash/man-side-driving.jpg',
    ];
    let loaded = 0;
    let active = true;
    const timeout = window.setTimeout(() => {
      if (active) setAssetsReady(true);
    }, 1600);

    for (const src of srcs) {
      const img = new Image();
      if (src.includes('man-side-driving')) {
        drivingImgRef.current = img;
      }
      const markOne = (): void => {
        loaded += 1;
        if (active && loaded >= srcs.length) {
          window.clearTimeout(timeout);
          setAssetsReady(true);
        }
      };
      img.onload = markOne;
      img.onerror = markOne;
      img.src = src;
    }

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [open, isJsdom]);

  // Gerçek kaydedilmiş ağır vasıta cold-start dizel marşı ses dosyası (yalnızca açılışta çalar)
  useEffect(() => {
    if (!open || freezeAtMs !== undefined || isJsdom || typeof Audio === 'undefined') return;
    const audio = new Audio('./splash/man-starter.mp3');
    audio.volume = 0.88;
    audio.preload = 'auto';
    starterAudioRef.current = audio;

    const timer = window.setTimeout(() => {
      tryPlayStarter();
    }, 100);

    return () => {
      window.clearTimeout(timer);
      audio.pause();
      audio.src = '';
      starterAudioRef.current = null;
    };
  }, [open, freezeAtMs, isJsdom, tryPlayStarter]);

  // 60 FPS sinema zaman çizelgesi döngüsü
  useEffect(() => {
    if (!open || !assetsReady || freezeAtMs !== undefined) return;
    doneRef.current = false;
    elapsedRef.current = 0;
    setElapsedMs(0);

    let rafId = 0;
    let prevTs = performance.now();

    const tick = (now: number): void => {
      const dt = Math.min(48, Math.max(0, now - prevTs));
      prevTs = now;
      const next = Math.min(SPLASH_TOTAL_DURATION_MS, elapsedRef.current + dt);
      elapsedRef.current = next;
      setElapsedMs(next);

      if (next >= SPLASH_TOTAL_DURATION_MS) {
        completeOnce();
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, assetsReady, freezeAtMs, completeOnce]);

  // Klavyede sessiz Escape çıkış desteği
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        completeOnce();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, completeOnce]);

  // High-DPI Gerçek Far Camı Işık Glinti + Dual-Band Paralaks Sürüş Kanvası
  useEffect(() => {
    if (!open || isJsdom) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const streetLamps: PassingStreetLamp[] = [
      { x: 1.15, speed: 0.72, warmth: '253, 224, 71' },
      { x: 1.82, speed: 0.72, warmth: '251, 146, 60' },
      { x: 2.48, speed: 0.72, warmth: '226, 232, 240' },
    ];

    let animId = 0;
    let prevTs = performance.now();
    let wheelAngle = 0;
    let roadScroll = 0;

    const renderCanvas = (now: number): void => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = canvas.clientWidth || 1280;
      const ch = canvas.clientHeight || 720;
      const targetW = Math.round(cw * dpr);
      const targetH = Math.round(ch * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      const tMs = freezeAtMs !== undefined ? freezeAtMs : elapsedRef.current;
      const dtSec = freezeAtMs !== undefined ? 0 : Math.min(0.05, (now - prevTs) / 1000);
      prevTs = now;

      // === SAHNE 1: GERÇEK FAR CAMI ÜZERİNDE KAYAR LED OPTİK PARILTI + KROM LOGO ===
      if (tMs < DIP_MID_MS) {
        if (tMs >= KAYAR_FAR_START_MS && tMs <= KAYAR_FAR_OUTER_MS) {
          const sweepProg = easeInOutCubic(
            (tMs - KAYAR_FAR_START_MS) / (KAYAR_FAR_OUTER_MS - KAYAR_FAR_START_MS)
          );
          if (sweepProg > 0.01 && sweepProg < 0.995) {
            const env = Math.sin(sweepProg * Math.PI) * 0.65;
            const headOffset = sweepProg * 0.068;
            ctx.save();
            ctx.globalCompositeOperation = 'screen';
            for (const tipXNorm of [0.39 - headOffset, 0.61 + headOffset]) {
              const tx = tipXNorm * cw;
              const ty = (0.774 - sweepProg * 0.016) * ch;
              const g = ctx.createRadialGradient(tx, ty, 0.5, tx, ty, cw * 0.014);
              g.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * env).toFixed(3)})`);
              g.addColorStop(0.4, `rgba(224, 242, 254, ${(0.35 * env).toFixed(3)})`);
              g.addColorStop(1, 'rgba(224, 242, 254, 0)');
              ctx.fillStyle = g;
              ctx.fillRect(0, 0, cw, ch);
            }
            ctx.restore();
          }
        }

        // Ön yüz aydınlanırken krom MAN amblemi üzerinden geçen gümüş parıltı (2.45s -> 3.25s)
        const crestRaw = (tMs - FRONT_LIT_START_MS) / 800;
        if (crestRaw >= 0 && crestRaw <= 1) {
          const crestEnv = Math.sin(crestRaw * Math.PI);
          const gx = (0.44 + easeInOutCubic(crestRaw) * 0.12) * cw;
          const gy = 0.706 * ch;
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          const gg = ctx.createRadialGradient(gx, gy, 0.5, gx, gy, cw * 0.03);
          gg.addColorStop(0, `rgba(255, 255, 255, ${(0.46 * crestEnv).toFixed(3)})`);
          gg.addColorStop(0.45, `rgba(224, 242, 254, ${(0.12 * crestEnv).toFixed(3)})`);
          gg.addColorStop(1, 'rgba(224, 242, 254, 0)');
          ctx.fillStyle = gg;
          ctx.fillRect(0, 0, cw, ch);
          ctx.restore();
        }
      }

      // === SAHNE 2: DUAL-BAND PARALAKS DÜNYA HAREKETİ + DOĞAL JANT + LAMBA YANSIMASI ===
      const driveAccel = easeInOutCubic((tMs - DRIVE_START_MS) / 950);
      if (tMs >= DRIVE_START_MS && driveAccel > 0.005) {
        if (freezeAtMs !== undefined || dtSec === 0) {
          const dtDrive = Math.max(0, (tMs - DRIVE_START_MS) / 1000);
          roadScroll = dtDrive * 0.82;
          wheelAngle = dtDrive * 16.5;
        } else {
          roadScroll += dtSec * driveAccel * 1.26;
          wheelAngle += dtSec * driveAccel * 22.0;
        }

        const drvImg = drivingImgRef.current;
        if (drvImg && drvImg.complete && drvImg.naturalWidth > 0) {
          if (!roadOffscreenRef.current) {
            roadOffscreenRef.current = document.createElement('canvas');
          }
          drawFeatheredMirroredBand(
            ctx,
            roadOffscreenRef.current,
            drvImg,
            cw,
            ch,
            0.695,
            1.0,
            0.05,
            true,
            roadScroll * 1.12,
            0.9 * driveAccel
          );

          if (!skyOffscreenRef.current) {
            skyOffscreenRef.current = document.createElement('canvas');
          }
          drawFeatheredMirroredBand(
            ctx,
            skyOffscreenRef.current,
            drvImg,
            cw,
            ch,
            0.0,
            0.245,
            0.055,
            false,
            roadScroll * 0.24,
            0.85 * driveAccel
          );
        }

        // Gerçekçi alaşım jant dönüşü
        const drawRealisticAlloyWheel = (cxNorm: number, cyNorm: number): void => {
          const cx = cxNorm * cw;
          const cy = cyNorm * ch;
          const rimR = cw * 0.0205;

          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(wheelAngle);

          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4;
            ctx.strokeStyle = `rgba(203, 213, 225, ${(0.16 * driveAccel).toFixed(3)})`;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(0, 0, rimR * 0.72, a, a + 0.34);
            ctx.stroke();

            ctx.strokeStyle = `rgba(15, 23, 42, ${(0.24 * driveAccel).toFixed(3)})`;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(0, 0, rimR * 0.52, a + 0.18, a + 0.45);
            ctx.stroke();
          }
          ctx.restore();
        };

        drawRealisticAlloyWheel(0.328, 0.65);
        drawRealisticAlloyWheel(0.691, 0.65);

        // Geçen sokak lambalarının kırmızı CNG tavan & cam yansıması (alpha <= 0.10)
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (let i = 0; i < streetLamps.length; i++) {
          const sl = streetLamps[i]!;
          const lampXNorm =
            dtSec > 0
              ? (sl.x =
                  sl.x - dtSec * driveAccel * sl.speed < -0.25
                    ? 1.55
                    : sl.x - dtSec * driveAccel * sl.speed)
              : 1.15 - ((roadScroll * 0.56 + i * 0.64) % 1.75);

          if (lampXNorm > 0.1 && lampXNorm < 0.88) {
            const lx = lampXNorm * cw;
            const wash = ctx.createRadialGradient(lx, ch * 0.33, 4, lx, ch * 0.43, cw * 0.14);
            wash.addColorStop(0, `rgba(${sl.warmth}, ${(0.1 * driveAccel).toFixed(3)})`);
            wash.addColorStop(0.55, `rgba(255, 255, 255, ${(0.035 * driveAccel).toFixed(3)})`);
            wash.addColorStop(1, 'rgba(255, 255, 255, 0)');
            ctx.save();
            ctx.beginPath();
            ctx.rect(cw * 0.115, ch * 0.265, cw * 0.76, ch * 0.32);
            ctx.clip();
            ctx.fillStyle = wash;
            ctx.fillRect(cw * 0.115, ch * 0.265, cw * 0.76, ch * 0.32);
            ctx.restore();
          }
        }
        ctx.restore();
      }

      if (freezeAtMs === undefined) {
        animId = window.requestAnimationFrame(renderCanvas);
      }
    };

    renderCanvas(performance.now());
    return () => {
      if (animId) window.cancelAnimationFrame(animId);
    };
  }, [open, freezeAtMs, isJsdom]);

  if (!open) return null;

  // --- SAHNE 1: YAVAŞ MAKRO KAYAR LED FAR & DOĞAL ÖN AYDINLATMA ---
  const kayarSweepProg = easeInOutCubic(
    (elapsedMs - KAYAR_FAR_START_MS) / (KAYAR_FAR_OUTER_MS - KAYAR_FAR_START_MS)
  );
  const projectorSettleProg = easeInOutCubic(
    (elapsedMs - KAYAR_FAR_OUTER_MS) / (PROJECTOR_BLOOM_END_MS - KAYAR_FAR_OUTER_MS)
  );

  let frontDarkClip: string | undefined;
  let frontDarkOpacity = 0;
  if (elapsedMs < KAYAR_FAR_START_MS) {
    frontDarkClip = 'inset(0% 50% 0% 50%)';
    frontDarkOpacity = 0;
  } else if (elapsedMs < KAYAR_FAR_OUTER_MS) {
    const clipX = 39.2 - kayarSweepProg * 8.0;
    frontDarkClip = `inset(0% ${clipX.toFixed(2)}% 0% ${clipX.toFixed(2)}%)`;
    frontDarkOpacity = easeOutCubic((elapsedMs - KAYAR_FAR_START_MS) / 260);
  } else if (elapsedMs < PROJECTOR_BLOOM_END_MS) {
    const clipX = 31.2 * (1 - projectorSettleProg);
    frontDarkClip = `inset(0% ${clipX.toFixed(2)}% 0% ${clipX.toFixed(2)}%)`;
    frontDarkOpacity = 1;
  } else {
    frontDarkClip = undefined;
    frontDarkOpacity = 1;
  }

  const frontSignReveal = easeOutCubic((elapsedMs - FOREHEAD_SIGN_REVEAL_MS) / 500);
  const frontLitOpacity =
    elapsedMs >= FRONT_LIT_START_MS
      ? easeInOutCubic((elapsedMs - FRONT_LIT_START_MS) / (FRONT_LIT_END_MS - FRONT_LIT_START_MS))
      : 0;

  // Makro stüdyo yakınlaştırması (0s: 1.11x far odaklı -> 3.4s: 1.01x tam kadraj)
  let act1Scale = 1.11;
  let act1TyPct = -2.0;
  if (elapsedMs <= PROJECTOR_BLOOM_END_MS) {
    const p1 = easeInOutCubic(elapsedMs / PROJECTOR_BLOOM_END_MS);
    act1Scale = 1.11 - p1 * 0.06;
    act1TyPct = -2.0 + p1 * 1.4;
  } else if (elapsedMs < DIP_MID_MS) {
    const p2 = easeInOutCubic(
      (elapsedMs - PROJECTOR_BLOOM_END_MS) / (DIP_MID_MS - PROJECTOR_BLOOM_END_MS)
    );
    act1Scale = 1.05 - p2 * 0.04;
    act1TyPct = -0.6 + p2 * 0.6;
  }

  // Temiz Siyah Stüdyo Dip Kesimi (3.40s -> 3.65s -> 3.90s, blur ve flaş olmadan)
  const frontSceneOpacity =
    elapsedMs < DIP_OUT_START_MS
      ? 1
      : elapsedMs < DIP_MID_MS
        ? 1 - easeInOutCubic((elapsedMs - DIP_OUT_START_MS) / (DIP_MID_MS - DIP_OUT_START_MS))
        : 0;

  const sideSceneOpacity =
    elapsedMs < DIP_MID_MS
      ? 0
      : elapsedMs < DIP_IN_END_MS
        ? easeInOutCubic((elapsedMs - DIP_MID_MS) / (DIP_IN_END_MS - DIP_MID_MS))
        : 1;

  // --- SAHNE 2: YAN PROFİL -> HEMEN YOLDA SÜRÜŞ HAREKETİ ---
  const drivingBlend =
    elapsedMs >= DRIVE_START_MS ? easeInOutCubic((elapsedMs - DRIVE_START_MS) / 900) : 0;

  let sideRigScale = 1.01;
  let sideRigTxPct = 0;
  let rigVibrationY = 0;
  if (elapsedMs >= DIP_MID_MS && elapsedMs < DRIVE_START_MS) {
    const pSide = clamp01((elapsedMs - DIP_MID_MS) / (DRIVE_START_MS - DIP_MID_MS));
    sideRigScale = 1.01 + pSide * 0.018;
  } else if (elapsedMs >= DRIVE_START_MS) {
    const driveProg = clamp01((elapsedMs - DRIVE_START_MS) / (FADE_OUT_START_MS - DRIVE_START_MS));
    sideRigScale = 1.028 + drivingBlend * 0.015;
    sideRigTxPct = -0.5 + easeInOutCubic(driveProg) * 1.3;
    if (freezeAtMs === undefined && drivingBlend > 0.05) {
      rigVibrationY = Math.sin(elapsedMs * 0.011) * 0.5 * drivingBlend;
    }
  }

  const sideSheenRaw = (elapsedMs - DIP_MID_MS) / 700;
  const sideSheenPct = sideSheenRaw >= 0 && sideSheenRaw <= 1 ? -18 + sideSheenRaw * 136 : null;

  const overlayOpacity =
    elapsedMs >= FADE_OUT_START_MS
      ? clamp01(
          1 - (elapsedMs - FADE_OUT_START_MS) / (SPLASH_TOTAL_DURATION_MS - FADE_OUT_START_MS)
        )
      : 1;

  const sceneTag = getSplashSceneTag(elapsedMs);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Konya Büyükşehir Belediyesi Kırmızı MAN Otobüsü"
      data-testid="konya-startup-splash"
      data-scene={sceneTag}
      onClick={tryPlayStarter}
      style={{ opacity: overlayOpacity }}
      className="fixed inset-0 z-[100] bg-[#000000] flex items-center justify-center overflow-hidden select-none"
    >
      <div
        className="relative overflow-hidden bg-[#000000]"
        style={{
          width: 'min(100vw, calc(100vh * 16 / 9))',
          height: 'min(100vh, calc(100vw * 9 / 16))',
        }}
      >
        <div
          className="absolute inset-0 will-change-transform"
          style={{
            transform: `translate3d(0, ${rigVibrationY.toFixed(2)}px, 0)`,
          }}
        >
          {/* SAHNE 1: KARANLIKTA YAVAŞ KAYAR LED FAR -> TAM ÖN AYDINLATMA */}
          <div
            data-testid="splash-scene-front"
            className="absolute inset-0 pointer-events-none"
            style={{
              opacity: frontSceneOpacity,
              transform: `translate3d(0, ${act1TyPct.toFixed(2)}%, 0) scale(${act1Scale.toFixed(4)})`,
            }}
          >
            <img
              src="./splash/man-front-dark.jpg"
              alt=""
              data-testid="splash-layer-front-dark"
              className="absolute inset-0 w-full h-full object-cover"
              style={{
                opacity: frontDarkOpacity,
                clipPath: frontDarkClip,
                filter: 'contrast(1.16) brightness(1.06) saturate(1.05)',
              }}
            />

            {frontSignReveal < 0.99 && (
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-[44%]"
                style={{
                  opacity: 1 - frontSignReveal,
                  background:
                    'linear-gradient(180deg, #000000 0%, #000000 74%, rgba(0,0,0,0) 100%)',
                }}
              />
            )}

            {projectorSettleProg < 0.99 && (
              <div
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[18%]"
                style={{
                  opacity: 1 - projectorSettleProg,
                  background: 'linear-gradient(0deg, #000000 0%, #000000 45%, rgba(0,0,0,0) 100%)',
                }}
              />
            )}

            <img
              src="./splash/man-front-lit.jpg"
              alt=""
              data-testid="splash-layer-front-lit"
              className="absolute inset-0 w-full h-full object-cover"
              style={{
                opacity: frontLitOpacity,
                filter: 'contrast(1.05) saturate(1.04)',
              }}
            />
          </div>

          {/* SAHNE 2: DOĞRUDAN YAN GÖRÜNÜM -> AKICI YOLDA SÜRÜŞ */}
          <div
            data-testid="splash-scene-side"
            className="absolute inset-0 pointer-events-none"
            style={{
              opacity: sideSceneOpacity,
              transform: `translate3d(${sideRigTxPct.toFixed(2)}%, 0, 0) scale(${sideRigScale.toFixed(4)})`,
            }}
          >
            <img
              src="./splash/man-side-stationary.jpg"
              alt=""
              data-testid="splash-layer-side-stationary"
              className="absolute inset-0 w-full h-full object-cover"
            />

            <img
              src="./splash/man-side-driving.jpg"
              alt=""
              data-testid="splash-layer-side-driving"
              className="absolute inset-0 w-full h-full object-cover"
              style={{ opacity: drivingBlend }}
            />

            {sideSheenPct !== null && (
              <div
                aria-hidden="true"
                className="absolute inset-0"
                style={{
                  mixBlendMode: 'overlay',
                  opacity: 0.12,
                  background: `linear-gradient(108deg, rgba(255,255,255,0) ${(sideSheenPct - 14).toFixed(1)}%, rgba(255,255,255,0.85) ${sideSheenPct.toFixed(1)}%, rgba(255,255,255,0) ${(sideSheenPct + 14).toFixed(1)}%)`,
                }}
              />
            )}
          </div>

          {/* High-DPI Kayar LED Glint & Dual-Band Paralaks Sürüş Kanvası */}
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="absolute inset-0 w-full h-full pointer-events-none"
          />
        </div>
      </div>
    </div>
  );
}
