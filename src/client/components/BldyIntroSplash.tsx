import React, { useCallback, useEffect, useId, useRef, useState } from "react";

export const INTRO_SEEN_STORAGE_KEY = "sprucefable_intro_seen_v1";

// Exact 10x scale of SpruceFableLogo (32x32 -> 320x320) so the animated mirrored S-Spire emblem matches pixel-for-pixel
const SPRUCE_PATHS = [
  "M 234.00 123.00 L 160.00 49.00 L 87.41 121.59 A 22.50 22.50 0 0 0 103.32 160.00 L 216.68 160.00 A 22.50 22.50 0 0 1 232.59 198.41 L 160.00 271.00 L 86.00 197.00",
  "M 119.50 127.50 L 160.00 87.00 L 200.50 127.50",
  "M 119.50 192.50 L 160.00 233.00 L 200.50 192.50",
] as const;

const COMPASS_ARCS: ReadonlyArray<{ cx: number; cy: number; r: number }> = [
  { cx: 160.0, cy: 160.0, r: 111.0 },
  { cx: 103.32, cy: 137.5, r: 22.5 },
  { cx: 216.68, cy: 182.5, r: 22.5 },
];

const ANCHOR_VERTICES: ReadonlyArray<[number, number]> = [
  [160.0, 49.0],
  [160.0, 87.0],
  [216.68, 160.0],
  [103.32, 160.0],
  [160.0, 233.0],
  [160.0, 271.0],
];

const LOOP_SPARK_COLORS = ["#6EE7B7", "#34D399", "#A7F3D0"] as const;
const LOOP_GLOW_COLORS = ["#10B981", "#34D399", "#6EE7B7"] as const;

// Perimeter of rounded squircle rect (x=5, y=5, w=310, h=310, rx=75)
const SQUIRCLE_PERIMETER = 1112;

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hue: string;
}

interface TipPoint {
  x: number;
  y: number;
  visible: boolean;
}

interface BldyIntroSplashProps {
  open: boolean;
  onComplete: () => void;
  /** Optional freeze time in ms for deterministic visual inspection via ?introFreeze=ms */
  freezeAtMs?: number | null;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function easeOutExpo(t: number): number {
  const c = clamp01(t);
  return c === 1 ? 1 : 1 - Math.pow(2, -10 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function segProgress(ms: number, startMs: number, endMs: number): number {
  if (ms <= startMs) return 0;
  if (ms >= endMs) return 1;
  return (ms - startMs) / (endMs - startMs);
}

export const BldyIntroSplash: React.FC<BldyIntroSplashProps> = ({
  open,
  onComplete,
  freezeAtMs = null,
}) => {
  const uid = useId().replace(/:/g, "");
  const [elapsedMs, setElapsedMs] = useState(0);
  const completedRef = useRef(false);

  const measureRefs = useRef<Array<SVGPathElement | null>>([null, null, null]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<SparkParticle[]>([]);
  const prevPtsRef = useRef<Array<{ x: number; y: number } | null>>([null, null, null]);
  const pathLensRef = useRef<number[]>([430, 430, 430]);

  const [tips, setTips] = useState<TipPoint[]>(() =>
    SPRUCE_PATHS.map(() => ({ x: 160, y: 160, visible: false }))
  );

  const finishNow = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    try {
      window.localStorage.setItem(INTRO_SEEN_STORAGE_KEY, "1");
      const url = new URL(window.location.href);
      if (url.searchParams.has("intro") || url.searchParams.has("introFreeze")) {
        url.searchParams.delete("intro");
        url.searchParams.delete("introFreeze");
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
      }
    } catch {
      // ignore storage or history errors
    }
    onComplete();
  }, [onComplete]);

  // Allow instant skip via Escape, Space, or Enter
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === " " || e.key === "Enter") {
        e.preventDefault();
        finishNow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, finishNow]);

  // Measure true SVG path lengths once mounted
  useEffect(() => {
    if (!open) return;
    const measured = measureRefs.current.map((el) => el?.getTotalLength() || 314);
    pathLensRef.current = measured;
  }, [open]);

  // Main 60fps animation timeline + canvas micro-sparks synced to exact SVG tip coordinates
  useEffect(() => {
    if (!open) return;
    completedRef.current = false;
    particlesRef.current = [];
    prevPtsRef.current = [null, null, null];

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion && freezeAtMs === null) {
      setElapsedMs(2200);
      const timer = setTimeout(() => finishNow(), 520);
      return () => clearTimeout(timer);
    }

    const TOTAL_DURATION_MS = 3080;
    let rafId = 0;
    let startTs: number | null = null;
    let lastTs: number | null = null;

    const drawFrame = (ms: number, dtSec: number) => {
      setElapsedMs(ms);

      const currentPts: Array<{ x: number; y: number } | null> = [null, null, null];
      const nextTips: TipPoint[] = [];

      for (let i = 0; i < 3; i++) {
        const startAt = 240 + i * 90;
        const endAt = 1360 + i * 90;
        const lead = easeInOutCubic(segProgress(ms, startAt, endAt));
        const el = measureRefs.current[i];
        const len = pathLensRef.current[i] || 430;
        if (el && lead > 0.005 && lead < 0.995) {
          const pt = el.getPointAtLength(lead * len);
          currentPts[i] = { x: pt.x, y: pt.y };
          nextTips.push({ x: pt.x, y: pt.y, visible: true });
        } else {
          nextTips.push({ x: 160, y: 160, visible: false });
        }
      }
      setTips(nextTips);

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(640 * dpr);
      const targetH = Math.round(440 * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, 640, 440);

      const emitFrom = (
        pt: { x: number; y: number } | null,
        prev: { x: number; y: number } | null,
        hue: string
      ) => {
        if (!pt) return;
        const sx = pt.x + 160;
        const sy = pt.y + 60;
        const dx = prev ? pt.x - prev.x : 0;
        const dy = prev ? pt.y - prev.y : -1;
        const mag = Math.hypot(dx, dy) || 1;
        const nx = -dx / mag;
        const ny = -dy / mag;

        const count = freezeAtMs !== null ? 4 : 1;
        for (let i = 0; i < count; i++) {
          const spread = (Math.random() - 0.5) * 1.15;
          const speed = 18 + Math.random() * 40;
          const vx = (nx * Math.cos(spread) - ny * Math.sin(spread)) * speed;
          const vy = (nx * Math.sin(spread) + ny * Math.cos(spread)) * speed;
          particlesRef.current.push({
            x: sx + (Math.random() - 0.5) * 2.5,
            y: sy + (Math.random() - 0.5) * 2.5,
            vx,
            vy,
            life: 0,
            maxLife: 0.28 + Math.random() * 0.24,
            size: 1.0 + Math.random() * 1.4,
            hue,
          });
        }
      };

      if (dtSec > 0 || freezeAtMs !== null) {
        for (let i = 0; i < 3; i++) {
          emitFrom(currentPts[i], prevPtsRef.current[i], LOOP_SPARK_COLORS[i]);
        }
      }
      prevPtsRef.current = currentPts;

      const alive: SparkParticle[] = [];
      for (const p of particlesRef.current) {
        const stepDt = freezeAtMs !== null ? 0.08 : dtSec;
        p.life += stepDt;
        if (p.life >= p.maxLife) continue;
        p.x += p.vx * stepDt;
        p.y += p.vy * stepDt;
        p.vx *= 0.94;
        p.vy *= 0.94;
        const alpha = (1 - p.life / p.maxLife) * 0.85;
        ctx.beginPath();
        ctx.fillStyle = p.hue;
        ctx.globalAlpha = alpha;
        ctx.arc(p.x, p.y, p.size * (1 - (p.life / p.maxLife) * 0.4), 0, Math.PI * 2);
        ctx.fill();
        alive.push(p);
      }
      particlesRef.current = alive.slice(-120);
      ctx.restore();
    };

    if (freezeAtMs !== null && Number.isFinite(freezeAtMs)) {
      const clamped = Math.max(0, Math.min(TOTAL_DURATION_MS - 100, freezeAtMs));
      for (let t = Math.max(0, clamped - 180); t <= clamped; t += 30) {
        drawFrame(t, 0.03);
      }
      return;
    }

    const tick = (now: number) => {
      if (startTs === null) startTs = now;
      const ms = now - startTs;
      const dtSec = lastTs === null ? 0.016 : Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      drawFrame(ms, dtSec);

      if (ms >= TOTAL_DURATION_MS) {
        finishNow();
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [open, freezeAtMs, finishNow]);

  if (!open) return null;

  const guideIn = easeOutCubic(segProgress(elapsedMs, 0, 540));
  const guideFade = 1 - easeInOutCubic(segProgress(elapsedMs, 1520, 2060));
  const guideAlpha = guideIn * guideFade;

  const loopLeads = [0, 1, 2].map((i) =>
    easeInOutCubic(segProgress(elapsedMs, 240 + i * 90, 1360 + i * 90))
  );
  const loopCores = [0, 1, 2].map((i) =>
    easeInOutCubic(segProgress(elapsedMs, 340 + i * 90, 1460 + i * 90))
  );

  // Core SpruceFable S-Spire strokes smoothly swell from hairline laser to exact 16.0 weight (10x of 1.60)
  const loopWidths = [0, 1, 2].map((i) =>
    lerp(1.8, 16.0, easeInOutCubic(segProgress(elapsedMs, 820 + i * 55, 1680 + i * 55)))
  );

  const echoFade =
    easeOutCubic(segProgress(elapsedMs, 300, 580)) *
    (1 - easeInOutCubic(segProgress(elapsedMs, 1440, 1780)));
  const echoOffset = lerp(6.5, 0, easeInOutCubic(segProgress(elapsedMs, 920, 1660)));

  const pulseT = segProgress(elapsedMs, 1520, 2120);
  const pulseRadius = lerp(4, 114, easeOutExpo(pulseT));
  const pulseOpacity = pulseT > 0 && pulseT < 1 ? (1 - pulseT) * 0.65 : 0;

  const frameTrace = easeInOutCubic(segProgress(elapsedMs, 1480, 2050));
  const frameFill = easeInOutCubic(segProgress(elapsedMs, 1720, 2180));
  const sheenT = segProgress(elapsedMs, 1920, 2460);
  const sheenOffset = lerp(-340, 420, easeInOutCubic(sheenT));
  const sheenOpacity = sheenT > 0 && sheenT < 1 ? Math.sin(sheenT * Math.PI) * 0.34 : 0;

  const wordT = easeOutCubic(segProgress(elapsedMs, 1840, 2320));
  const wordY = lerp(12, 0, wordT);
  const wordTracking = lerp(0.16, -0.025, wordT);

  const haloScale = lerp(0.75, 1.06, easeOutCubic(segProgress(elapsedMs, 150, 1950)));
  const haloOpacity =
    easeOutCubic(segProgress(elapsedMs, 100, 900)) *
    (1 - easeInOutCubic(segProgress(elapsedMs, 2550, 3080)));

  const exitT = easeInOutCubic(segProgress(elapsedMs, 2560, 3080));
  const rootOpacity = 1 - exitT;
  const stageScale = lerp(1, 1.03, exitT);

  const lens = pathLensRef.current;
  const isLightMode =
    typeof document !== "undefined" && document.documentElement.classList.contains("light");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SpruceFable opening animation"
      onClick={finishNow}
      style={{ opacity: rootOpacity }}
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center select-none overflow-hidden cursor-pointer ${
        isLightMode ? "bg-[#F4F6FA]" : "bg-[#08090D]"
      }`}
    >
      {/* Subtle blueprint micro-dot background */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: isLightMode
            ? "radial-gradient(rgba(16, 185, 129, 0.16) 1px, transparent 1px)"
            : "radial-gradient(rgba(110, 231, 183, 0.14) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
          maskImage:
            "radial-gradient(circle at center, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.22) 44%, transparent 72%)",
          WebkitMaskImage:
            "radial-gradient(circle at center, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.22) 44%, transparent 72%)",
          opacity: 0.45 + guideAlpha * 0.45,
        }}
      />

      {/* Ambient indigo-cyan volumetric glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-[520px] h-[520px] rounded-full blur-[96px]"
        style={{
          background: isLightMode
            ? "radial-gradient(circle, rgba(17, 19, 24, 0.10) 0%, rgba(100, 116, 139, 0.05) 46%, transparent 74%)"
            : "radial-gradient(circle, rgba(248, 250, 252, 0.16) 0%, rgba(148, 163, 184, 0.07) 46%, transparent 74%)",
          transform: `scale(${haloScale})`,
          opacity: haloOpacity,
        }}
      />

      {/* Main animated logo stage */}
      <div
        className="relative flex flex-col items-center"
        style={{ transform: `scale(${stageScale})` }}
      >
        <div className="relative w-[min(640px,92vw)] aspect-[640/440] flex items-center justify-center">
          <svg
            viewBox="0 0 640 440"
            className="w-full h-full overflow-visible"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <linearGradient id={`${uid}-tile`} x1="160" y1="0" x2="160" y2="320" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="60%" stopColor="#F7F8FA" />
                <stop offset="100%" stopColor="#ECEFF4" />
              </linearGradient>

              <linearGradient id={`${uid}-laser`} x1="40" y1="40" x2="280" y2="280" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#10B981" />
                <stop offset="50%" stopColor="#34D399" />
                <stop offset="100%" stopColor="#ECFDF5" />
              </linearGradient>

              <linearGradient id={`${uid}-rim`} x1="0" y1="0" x2="320" y2="320" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#6EE7B7" stopOpacity="0.85" />
                <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0.65" />
              </linearGradient>

              <linearGradient id={`${uid}-sheen`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                <stop offset="48%" stopColor="#FFFFFF" stopOpacity="0.7" />
                <stop offset="52%" stopColor="#A7F3D0" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </linearGradient>

              <filter id={`${uid}-glow`} x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="7" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>

              <filter id={`${uid}-soft-bloom`} x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="12" />
              </filter>

              <clipPath id={`${uid}-squircle-clip`}>
                <rect x="5" y="5" width="310" height="310" rx="75" />
              </clipPath>
            </defs>

            {/* Centered 320x320 icon coordinate system (offset +160, +60 inside 640x440 canvas) */}
            <g transform="translate(160 60)">
              {/* Invisible path measurement nodes */}
              {SPRUCE_PATHS.map((d, idx) => (
                <path
                  key={`measure-${idx}`}
                  ref={(el) => {
                    measureRefs.current[idx] = el;
                  }}
                  d={d}
                  stroke="none"
                  fill="none"
                />
              ))}

              {/* Phase 1: Kinetic architectural blueprint construction lines, 45-deg axes & tangent compass circles */}
              {guideAlpha > 0.005 && (
                <g opacity={guideAlpha}>
                  {/* Center cross axes */}
                  <line
                    x1={lerp(160, -150, guideIn)}
                    x2={lerp(160, 470, guideIn)}
                    y1="160"
                    y2="160"
                    stroke="#34D399"
                    strokeOpacity="0.28"
                    strokeWidth="0.85"
                    strokeDasharray="4 6"
                  />
                  <line
                    x1="160"
                    x2="160"
                    y1={lerp(160, -45, guideIn)}
                    y2={lerp(160, 365, guideIn)}
                    stroke="#10B981"
                    strokeOpacity="0.28"
                    strokeWidth="0.85"
                    strokeDasharray="4 6"
                  />
                  {/* 45-degree Swiss architectural diagonal guides */}
                  <line
                    x1={lerp(160, 20, guideIn)}
                    y1={lerp(160, 20, guideIn)}
                    x2={lerp(160, 300, guideIn)}
                    y2={lerp(160, 300, guideIn)}
                    stroke="#6EE7B7"
                    strokeOpacity="0.18"
                    strokeWidth="0.75"
                    strokeDasharray="3 7"
                  />
                  <line
                    x1={lerp(160, 300, guideIn)}
                    y1={lerp(160, 20, guideIn)}
                    x2={lerp(160, 20, guideIn)}
                    y2={lerp(160, 300, guideIn)}
                    stroke="#6EE7B7"
                    strokeOpacity="0.18"
                    strokeWidth="0.75"
                    strokeDasharray="3 7"
                  />

                  {/* Precision geometric compass circles matching the S-Spire arcs and circumcircle */}
                  {COMPASS_ARCS.map(({ cx, cy, r }, idx) => {
                    const circ = 2 * Math.PI * r;
                    return (
                      <circle
                        key={`compass-${idx}`}
                        cx={cx}
                        cy={cy}
                        r={r}
                        stroke={LOOP_GLOW_COLORS[idx]}
                        strokeOpacity={idx === 0 ? "0.22" : "0.34"}
                        strokeWidth="0.85"
                        strokeDasharray={circ}
                        strokeDashoffset={circ * (1 - guideIn)}
                      />
                    );
                  })}

                  {/* Precision anchor crosshairs on the S-Spire apexes and arc tangents */}
                  {[...ANCHOR_VERTICES, [160, 160] as [number, number]].map(([cx, cy], idx) => (
                    <g key={idx} transform={`translate(${cx} ${cy})`} opacity={guideIn}>
                      <line x1="-4" x2="4" y1="0" y2="0" stroke="#A7F3D0" strokeWidth="0.9" strokeOpacity="0.62" />
                      <line x1="0" x2="0" y1="-4" y2="4" stroke="#A7F3D0" strokeWidth="0.9" strokeOpacity="0.62" />
                      <circle r="1.5" fill="#ECFDF5" fillOpacity="0.75" />
                    </g>
                  ))}
                </g>
              )}

              {/* Phase 3: Obsidian squircle icon backdrop + rim trace + diagonal specular sheen */}
              <rect
                x="5"
                y="5"
                width="310"
                height="310"
                rx="75"
                fill={`url(#${uid}-tile)`}
                fillOpacity={frameFill}
              />

              {/* Subtle crisp resting border once settled */}
              <rect
                x="5"
                y="5"
                width="310"
                height="310"
                rx="75"
                stroke="#000000"
                strokeOpacity={frameFill * 0.1}
                strokeWidth="3.2"
              />

              {/* Animated luminous perimeter trace */}
              {frameTrace > 0.005 && (
                <rect
                  x="5"
                  y="5"
                  width="310"
                  height="310"
                  rx="75"
                  stroke={`url(#${uid}-rim)`}
                  strokeWidth="2.4"
                  strokeOpacity={Math.max(0.14, 1 - frameFill * 0.72)}
                  strokeDasharray={SQUIRCLE_PERIMETER}
                  strokeDashoffset={SQUIRCLE_PERIMETER * (1 - frameTrace)}
                />
              )}

              {/* Specular light sweep clipped inside the squircle */}
              {sheenOpacity > 0.005 && (
                <g clipPath={`url(#${uid}-squircle-clip)`} opacity={sheenOpacity}>
                  <rect
                    x={sheenOffset}
                    y="-80"
                    width="95"
                    height="480"
                    transform="rotate(24 160 160)"
                    fill={`url(#${uid}-sheen)`}
                  />
                </g>
              )}

              {/* Phase 2A-2B: Luminous bloom, wireframe echoes, and laser traces clipped to the squircle */}
              <g clipPath={`url(#${uid}-squircle-clip)`}>
                {SPRUCE_PATHS.map((d, idx) =>
                  loopLeads[idx] > 0.005 ? (
                    <path
                      key={`bloom-${idx}`}
                      d={d}
                      stroke={`url(#${uid}-laser)`}
                      strokeWidth={lerp(11, 18, loopCores[idx])}
                      strokeOpacity={(1 - frameFill * 0.85) * 0.34}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray={lens[idx]}
                      strokeDashoffset={lens[idx] * (1 - loopLeads[idx])}
                      filter={`url(#${uid}-soft-bloom)`}
                    />
                  ) : null
                )}

                {echoFade > 0.01 && (
                  <g opacity={echoFade}>
                    {SPRUCE_PATHS.map((d, idx) => {
                      const angle = (idx * 120 * Math.PI) / 180;
                      const ox = Math.cos(angle) * echoOffset;
                      const oy = Math.sin(angle) * echoOffset;
                      return (
                        <path
                          key={`echo-${idx}`}
                          d={d}
                          stroke={LOOP_GLOW_COLORS[idx]}
                          strokeWidth="1.25"
                          strokeOpacity="0.6"
                          strokeDasharray={lens[idx]}
                          strokeDashoffset={lens[idx] * (1 - loopLeads[idx])}
                          transform={`translate(${ox} ${oy})`}
                        />
                      );
                    })}
                  </g>
                )}

                {frameFill < 0.96 &&
                  SPRUCE_PATHS.map((d, idx) =>
                    loopLeads[idx] > 0.005 ? (
                      <path
                        key={`laser-${idx}`}
                        d={d}
                        stroke={`url(#${uid}-laser)`}
                        strokeWidth="3.0"
                        strokeOpacity={1 - frameFill * 0.9}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeDasharray={lens[idx]}
                        strokeDashoffset={lens[idx] * (1 - loopLeads[idx])}
                        filter={`url(#${uid}-glow)`}
                      />
                    ) : null
                  )}
              </g>

              {/* Phase 2C: Final sculpted SpruceFable S-Spire strokes clipped cleanly to the squircle */}
              <g clipPath={`url(#${uid}-squircle-clip)`}>
                {SPRUCE_PATHS.map((d, idx) =>
                  loopCores[idx] > 0.005 ? (
                    <path
                      key={`core-${idx}`}
                      d={d}
                      stroke={isLightMode || frameFill >= 0.45 ? "#111318" : "#FFFFFF"}
                      strokeWidth={loopWidths[idx]}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray={lens[idx]}
                      strokeDashoffset={lens[idx] * (1 - loopCores[idx])}
                    />
                  ) : null
                )}
              </g>

              {/* Glowing photon heads riding the 5 drawing tips */}
              {tips.map((tip, idx) =>
                tip.visible ? (
                  <g
                    key={`tip-${idx}`}
                    transform={`translate(${tip.x} ${tip.y})`}
                    filter={`url(#${uid}-glow)`}
                  >
                    <circle r="7.5" fill={LOOP_GLOW_COLORS[idx]} fillOpacity="0.45" />
                    <circle r="3.2" fill="#FFFFFF" />
                  </g>
                ) : null
              )}

              {/* Phase 3: Convergence shockwave ring at the exact center (160, 160) */}
              {pulseOpacity > 0.005 && (
                <g transform="translate(160 160)">
                  <circle
                    r={pulseRadius}
                    stroke="#6EE7B7"
                    strokeWidth="2"
                    strokeOpacity={pulseOpacity}
                  />
                  <circle
                    r={pulseRadius * 0.56}
                    stroke="#10B981"
                    strokeWidth="1.2"
                    strokeOpacity={pulseOpacity * 0.8}
                  />
                </g>
              )}
            </g>
          </svg>

          {/* Synced 60fps micro-spark particle overlay */}
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full"
          />
        </div>

        {/* Crisp studio wordmark rise */}
        <div
          className="-mt-4 flex flex-col items-center gap-1.5"
          style={{
            opacity: wordT,
            transform: `translateY(${wordY}px)`,
          }}
        >
          <span
            className={`text-[28px] font-semibold leading-none ${
              isLightMode ? "text-[#111318]" : "text-[#F6F7FA]"
            }`}
            style={{ letterSpacing: `${wordTracking}em` }}
          >
            SpruceFable
          </span>
          <span
            className={`text-[12px] font-mono tracking-[0.06em] ${
              isLightMode ? "text-[#596170]" : "text-[#8B92A1]"
            }`}
          >
            LOCAL AI ENGINEERING HARNESS
          </span>
        </div>
      </div>

      {/* Accessible focusable skip affordance */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          finishNow();
        }}
        className={`absolute bottom-7 px-3 py-1 rounded-full text-[11px] font-mono tracking-wide transition-opacity cursor-pointer ${
          isLightMode
            ? "text-[#495160] hover:text-[#111318] hover:bg-black/5"
            : "text-[#A3AAB8] hover:text-[#F6F7FA] hover:bg-white/5"
        }`}
        style={{ opacity: elapsedMs > 200 ? 1 - exitT : 0 }}
      >
        Click anywhere or press Esc to skip
      </button>
    </div>
  );
};
