import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { triggerTrackpadHaptic } from "../lib/haptics";

export interface SteppedSliderOption {
  value: string;
  label: string;
  shortLabel?: string;
  description?: string;
}

interface SteppedSliderProps {
  label: string;
  ariaLabel: string;
  icon?: React.ReactNode;
  value: string;
  options: SteppedSliderOption[];
  onChange: (value: string) => void;
}

interface SparkSpec {
  id: number;
  dx: number;
  dy: number;
  size: number;
  delayMs: number;
  color: string;
}

interface RightSurgeState {
  key: number;
  edgePct: number;
  intensity: number;
  isMax: boolean;
  sparks: SparkSpec[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function createSurgeSparks(key: number, intensity: number, isMax: boolean): SparkSpec[] {
  const count = isMax ? 7 : Math.max(4, Math.round(3 + intensity * 3));
  const palette = isMax
    ? ["#FFFFFF", "#6EE7B7", "#38BDF8", "#C4B5FD"]
    : intensity >= 0.6
      ? ["#FFFFFF", "#7DD3FC", "#A5B4FC"]
      : ["#FFFFFF", "#BAE6FD"];
  const specs: SparkSpec[] = [];
  for (let i = 0; i < count; i++) {
    const spread = count > 1 ? i / (count - 1) - 0.5 : 0;
    const speed = (isMax ? 16 : 10 + intensity * 6) + (i % 2) * 4;
    specs.push({
      id: key * 16 + i,
      dx: Math.round(speed * (0.75 + Math.abs(spread) * 0.3)),
      dy: Math.round(spread * (isMax ? 26 : 18)),
      size: isMax && i % 2 === 0 ? 3.2 : 2.4,
      delayMs: (i % 3) * 22,
      color: palette[i % palette.length],
    });
  }
  return specs;
}

export const SteppedSlider: React.FC<SteppedSliderProps> = ({
  label,
  ariaLabel,
  icon,
  value,
  options,
  onChange,
}) => {
  const count = options.length;
  const activeIdx = useMemo(() => {
    const idx = options.findIndex((o) => o.value === value);
    return idx >= 0 ? idx : 0;
  }, [options, value]);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const lastCommittedIdxRef = useRef<number>(activeIdx);
  const lastPointerXRef = useRef<number | null>(null);
  const surgeSeqRef = useRef<number>(0);
  const surgeTimerRef = useRef<number | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [dragVisualPct, setDragVisualPct] = useState<number | null>(null);
  const [dragDirection, setDragDirection] = useState<-1 | 0 | 1>(0);
  const [rightSurge, setRightSurge] = useState<RightSurgeState | null>(null);
  const [labelPulseKey, setLabelPulseKey] = useState(0);

  useEffect(() => {
    lastCommittedIdxRef.current = activeIdx;
  }, [activeIdx]);

  useEffect(() => {
    return () => {
      if (surgeTimerRef.current !== null) {
        window.clearTimeout(surgeTimerRef.current);
      }
    };
  }, []);

  const visibleLabelIndices = useMemo(() => {
    if (count <= 4) {
      return options.map((_, i) => i);
    }
    const mid = Math.floor((count - 1) / 2);
    return [0, mid, count - 1];
  }, [count, options]);

  const segmentPctForIndex = useCallback(
    (idx: number) => {
      if (count <= 1) return 100;
      return ((idx + 1) / count) * 100;
    },
    [count]
  );

  const commitIndex = useCallback(
    (nextIdx: number, opts?: { fromRightwardMotion?: boolean }) => {
      if (count <= 0) return;
      const clampedIdx = clamp(nextIdx, 0, count - 1);
      const prevIdx = lastCommittedIdxRef.current;
      if (clampedIdx === prevIdx) return;

      lastCommittedIdxRef.current = clampedIdx;
      const target = options[clampedIdx];
      if (!target) return;

      const movingRight = clampedIdx > prevIdx || Boolean(opts?.fromRightwardMotion);
      const intensity = count > 1 ? clampedIdx / (count - 1) : 1;
      const isMax = clampedIdx === count - 1;

      if (movingRight) {
        if (isMax) {
          triggerTrackpadHaptic("generic", { doublePulse: true });
        } else {
          triggerTrackpadHaptic("levelChange");
        }
        surgeSeqRef.current += 1;
        const seq = surgeSeqRef.current;
        const edgePct = segmentPctForIndex(clampedIdx);
        setRightSurge({
          key: seq,
          edgePct,
          intensity,
          isMax,
          sparks: createSurgeSparks(seq, intensity, isMax),
        });
        setLabelPulseKey(seq);
        if (surgeTimerRef.current !== null) {
          window.clearTimeout(surgeTimerRef.current);
        }
        surgeTimerRef.current = window.setTimeout(() => {
          setRightSurge((curr) => (curr && curr.key === seq ? null : curr));
        }, 480);
      } else {
        triggerTrackpadHaptic("alignment");
      }

      onChange(target.value);
    },
    [count, options, onChange, segmentPctForIndex]
  );

  const evaluatePointer = useCallback(
    (clientX: number, initialDown = false) => {
      const el = trackRef.current;
      if (!el || count <= 1) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;

      const rawRatio = clamp((clientX - rect.left) / rect.width, 0, 1);
      const snapIdx = clamp(Math.floor(rawRatio * count), 0, count - 1);
      const snapPct = segmentPctForIndex(snapIdx);
      const minPct = (1 / count) * 100 * 0.78;
      // Blend live pointer edge with snapped segment so dragging feels fluid yet magnetically detented
      const livePct = clamp(rawRatio * 100, minPct, 100);
      const blendedPct = snapPct + (livePct - snapPct) * 0.34;
      setDragVisualPct(clamp(blendedPct, minPct, 100));

      const prevX = lastPointerXRef.current;
      if (prevX !== null) {
        const dx = clientX - prevX;
        if (dx > 0.75) setDragDirection(1);
        else if (dx < -0.75) setDragDirection(-1);
      }
      lastPointerXRef.current = clientX;

      if (snapIdx !== lastCommittedIdxRef.current) {
        commitIndex(snapIdx);
      } else if (initialDown) {
        triggerTrackpadHaptic("alignment");
      }
    },
    [count, commitIndex, segmentPctForIndex]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.currentTarget.focus();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
    setIsDragging(true);
    setDragDirection(0);
    lastPointerXRef.current = e.clientX;
    evaluatePointer(e.clientX, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    evaluatePointer(e.clientX, false);
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    setIsDragging(false);
    setDragVisualPct(null);
    setDragDirection(0);
    lastPointerXRef.current = null;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (count <= 1) return;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      commitIndex(activeIdx + 1, { fromRightwardMotion: true });
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      commitIndex(activeIdx - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      commitIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      commitIndex(count - 1, { fromRightwardMotion: true });
    }
  };

  if (count === 0) return null;

  const activeOpt = options[activeIdx] ?? options[0];
  const intensity = count > 1 ? activeIdx / (count - 1) : 1;
  const snappedFillPct = segmentPctForIndex(activeIdx);
  const displayFillPct = dragVisualPct ?? snappedFillPct;
  const isMax = count > 1 && activeIdx === count - 1;
  const isPushingRight = isDragging && dragDirection === 1;

  // Progressive full-bar energy fill as users drag further right
  const fillBackground =
    intensity >= 0.8
      ? "linear-gradient(90deg, var(--accent) 0%, color-mix(in srgb, var(--accent) 52%, #38bdf8) 64%, color-mix(in srgb, var(--accent) 34%, #34d399) 100%)"
      : intensity >= 0.45
        ? "linear-gradient(90deg, color-mix(in srgb, var(--accent) 82%, var(--bg-surface)) 0%, var(--accent) 72%, color-mix(in srgb, var(--accent) 72%, #38bdf8) 100%)"
        : "linear-gradient(90deg, color-mix(in srgb, var(--accent) 58%, var(--bg-surface)) 0%, color-mix(in srgb, var(--accent) 86%, var(--bg-surface)) 100%)";

  const fillGlow =
    isMax || isPushingRight
      ? "0 0 14px color-mix(in srgb, var(--accent) 42%, transparent)"
      : intensity >= 0.5
        ? "0 0 8px color-mix(in srgb, var(--accent) 24%, transparent)"
        : "none";

  return (
    <div className="space-y-1.5 select-none">
      {/* Header: micro label on left, animated full untruncated current value on right */}
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
          <span
            className={`inline-flex transition-transform duration-150 ${
              rightSurge ? "scale-110 text-[var(--accent-ink)]" : ""
            }`}
          >
            {icon}
          </span>
          <span>{label}</span>
        </span>
        <span
          key={labelPulseKey}
          className={`text-[11px] font-medium truncate transition-colors ${
            rightSurge ? "sf-slider-label-pop text-[var(--accent-ink)]" : "text-[var(--ink)]"
          }`}
          title={activeOpt.description || activeOpt.label}
        >
          {activeOpt.label}
        </span>
      </div>

      {count > 1 && (
        <>
          {/* Full-height tactile slider bar with magnetic snap, trackpad haptics, and right-drag animation */}
          <div className="relative">
            <div
              ref={trackRef}
              role="slider"
              tabIndex={0}
              aria-label={ariaLabel}
              aria-valuemin={0}
              aria-valuemax={count - 1}
              aria-valuenow={activeIdx}
              aria-valuetext={activeOpt.label}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={handleKeyDown}
              className={`relative h-7 w-full rounded-lg bg-[var(--bg-canvas)] border overflow-hidden cursor-ew-resize touch-none transition-[border-color,box-shadow] duration-150 ${
                isDragging || rightSurge
                  ? "border-[var(--accent-ring)]"
                  : "border-[var(--border)] hover:border-[var(--border-strong)]"
              } ${rightSurge?.isMax ? "sf-slider-max-pop" : ""}`}
              style={{ boxShadow: fillGlow }}
            >
              {/* Full-height progressive fill bar */}
              <div
                className={`absolute inset-y-0 left-0 rounded-[7px] overflow-hidden ${
                  isDragging ? "transition-[width] duration-75 ease-out" : "transition-[width] duration-150 ease-out"
                }`}
                style={{
                  width: `${displayFillPct}%`,
                  background: fillBackground,
                }}
              >
                {/* Top specular glass rim */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-[1px] bg-white/30"
                />

                {/* Continuous directional shimmer while actively dragging toward the right */}
                {(isPushingRight || isMax) && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 sf-slider-drag-sheen"
                    style={{
                      backgroundImage:
                        "linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.06) 35%, rgba(255,255,255,0.28) 50%, rgba(255,255,255,0.06) 65%, transparent 100%)",
                      opacity: isPushingRight ? 0.95 : 0.45,
                    }}
                  />
                )}

                {/* Kinetic right-sweep light ribbon on every rightward step snap */}
                {rightSurge && (
                  <div
                    key={`sweep-${rightSurge.key}`}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 w-12 sf-slider-sweep"
                    style={{
                      background:
                        "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.65) 50%, transparent 100%)",
                    }}
                  />
                )}

                {/* Tactile leading-edge grip handle */}
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute right-[5px] top-1/2 -translate-y-1/2 w-[3px] rounded-full bg-white/95 shadow-[0_0_6px_rgba(0,0,0,0.35)] transition-[height,opacity] duration-150 ${
                    isDragging ? "h-4 opacity-100" : "h-3 opacity-85"
                  }`}
                />
              </div>

              {/* Subtle integrated discrete step dividers across the full bar */}
              {Array.from({ length: count - 1 }, (_, i) => {
                const boundaryPct = ((i + 1) / count) * 100;
                const insideFill = boundaryPct < displayFillPct - 3;
                return (
                  <span
                    key={`div-${i}`}
                    aria-hidden="true"
                    className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[1.5px] h-2.5 rounded-full transition-colors ${
                      insideFill ? "bg-white/30" : "bg-[var(--border-strong)]/80"
                    }`}
                    style={{ left: `${boundaryPct}%` }}
                  />
                );
              })}
            </div>

            {/* Overflow-visible leading-edge impulse flare + micro-spark burst on rightward steps */}
            {rightSurge && (
              <div
                key={`fx-${rightSurge.key}`}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-visible"
              >
                <span
                  className="absolute top-1/2 w-5 h-5 rounded-full sf-slider-edge-flare"
                  style={{
                    left: `${Math.min(97, rightSurge.edgePct)}%`,
                    background:
                      "radial-gradient(circle, rgba(255,255,255,0.8) 0%, color-mix(in srgb, var(--accent) 55%, transparent) 55%, transparent 75%)",
                  }}
                />
                {rightSurge.sparks.map((sp) => (
                  <span
                    key={sp.id}
                    className="absolute top-1/2 rounded-full sf-slider-spark"
                    style={
                      {
                        left: `${Math.min(97, rightSurge.edgePct)}%`,
                        width: `${sp.size}px`,
                        height: `${sp.size}px`,
                        marginTop: `${-sp.size / 2}px`,
                        backgroundColor: sp.color,
                        boxShadow: `0 0 6px ${sp.color}`,
                        animationDelay: `${sp.delayMs}ms`,
                        "--sf-dx": `${sp.dx}px`,
                        "--sf-dy": `${sp.dy}px`,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>
            )}
          </div>

          {/* Clickable stop labels beneath the full bar */}
          <div className="relative h-3.5 text-[10px] leading-none">
            {visibleLabelIndices.map((idx) => {
              const opt = options[idx];
              const isSelected = idx === activeIdx;
              const centerPct = ((idx + 0.5) / count) * 100;
              const alignClass =
                idx === 0
                  ? "left-0 translate-x-0 text-left"
                  : idx === count - 1
                    ? "right-0 translate-x-0 text-right"
                    : "-translate-x-1/2 text-center";
              return (
                <button
                  key={opt.value}
                  type="button"
                  title={opt.description || opt.label}
                  onClick={() => commitIndex(idx)}
                  style={idx === 0 || idx === count - 1 ? undefined : { left: `${centerPct}%` }}
                  className={`absolute top-0 ${alignClass} cursor-pointer transition-colors whitespace-nowrap ${
                    isSelected
                      ? "text-[var(--ink)] font-medium"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
                  }`}
                >
                  {opt.shortLabel ?? opt.label}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
