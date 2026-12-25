import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardCopy,
  Copy,
  Download,
  Eraser,
  Film,
  Grid2x2,
  Highlighter,
  Loader2,
  Paperclip,
  Pen,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { safeCopyText } from "../lib/markdown";
import { CustomVideoPlayer } from "./CustomVideoPlayer";

export interface LightboxMediaItem {
  src: string;
  name: string;
  kind?: "image" | "video";
  downloadUrl?: string;
  localPath?: string;
  posterUrl?: string | null;
  captionsUrl?: string | null;
}

export interface LightboxImageTarget extends LightboxMediaItem {
  gallery?: LightboxMediaItem[];
}

export interface ImageIterationRequest {
  file: File;
  prompt: string;
  target: "same" | "new";
  mode: "send" | "attach";
  hasAnnotations: boolean;
  sourceName: string;
  sourceLocalPath?: string;
}

interface ImageAnnotationLightboxProps {
  image: LightboxImageTarget | null;
  hasActiveThread: boolean;
  activeThreadTitle?: string | null;
  canIterate: boolean;
  onClose: () => void;
  onIterate: (request: ImageIterationRequest) => Promise<void>;
}

type AnnotationTool = "pen" | "highlighter" | "arrow" | "rect" | "ellipse" | "text" | "eraser";
type StrokeSize = "sm" | "md" | "lg";

interface Point {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

type Annotation =
  | {
      id: string;
      kind: "pen" | "highlighter";
      color: string;
      size: StrokeSize;
      points: Point[];
    }
  | {
      id: string;
      kind: "arrow" | "rect" | "ellipse";
      color: string;
      size: StrokeSize;
      start: Point;
      end: Point;
    }
  | {
      id: string;
      kind: "text";
      color: string;
      size: StrokeSize;
      pos: Point;
      text: string;
    };

const COLORS: Array<{ value: string; label: string }> = [
  { value: "#ef4444", label: "Red" },
  { value: "#f59e0b", label: "Amber" },
  { value: "#10b981", label: "Green" },
  { value: "#38bdf8", label: "Blue" },
  { value: "#ffffff", label: "White" },
  { value: "#111318", label: "Black" },
];

const TOOLS: Array<{
  id: AnnotationTool;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "pen", label: "Draw", shortcut: "P", icon: Pen },
  { id: "highlighter", label: "Highlight", shortcut: "H", icon: Highlighter },
  { id: "arrow", label: "Arrow (Shift snaps 45deg)", shortcut: "A", icon: ArrowUpRight },
  { id: "rect", label: "Rectangle (Shift for square)", shortcut: "R", icon: Square },
  { id: "ellipse", label: "Circle (Shift for circle)", shortcut: "O", icon: Circle },
  { id: "text", label: "Text label", shortcut: "T", icon: Type },
  { id: "eraser", label: "Erase stroke", shortcut: "E", icon: Eraser },
];

function distPointToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function hitTestAnnotation(ann: Annotation, pt: Point, tolerance = 0.025): boolean {
  if ("points" in ann) {
    const tol = ann.kind === "highlighter" ? tolerance * 1.6 : tolerance;
    if (ann.points.length === 1) {
      return Math.hypot(ann.points[0].x - pt.x, ann.points[0].y - pt.y) <= tol;
    }
    for (let i = 1; i < ann.points.length; i++) {
      const a = ann.points[i - 1];
      const b = ann.points[i];
      if (distPointToSegment(pt.x, pt.y, a.x, a.y, b.x, b.y) <= tol) return true;
    }
    return false;
  }
  if ("pos" in ann) {
    const approxW = Math.min(0.45, Math.max(0.08, ann.text.length * 0.014));
    const startX = Math.min(ann.pos.x, Math.max(0.02, 0.98 - approxW));
    return (
      pt.x >= startX - 0.02 &&
      pt.x <= startX + approxW + 0.02 &&
      Math.abs(pt.y - ann.pos.y) <= 0.04
    );
  }
  const minX = Math.min(ann.start.x, ann.end.x);
  const maxX = Math.max(ann.start.x, ann.end.x);
  const minY = Math.min(ann.start.y, ann.end.y);
  const maxY = Math.max(ann.start.y, ann.end.y);
  if (pt.x < minX - tolerance || pt.x > maxX + tolerance || pt.y < minY - tolerance || pt.y > maxY + tolerance) {
    return false;
  }
  if (ann.kind === "arrow") {
    return distPointToSegment(pt.x, pt.y, ann.start.x, ann.start.y, ann.end.x, ann.end.y) <= tolerance;
  }
  if (ann.kind === "rect") {
    // Hit-test hollow rectangle perimeter edges only so interior markup stays erasable
    return (
      distPointToSegment(pt.x, pt.y, minX, minY, maxX, minY) <= tolerance ||
      distPointToSegment(pt.x, pt.y, maxX, minY, maxX, maxY) <= tolerance ||
      distPointToSegment(pt.x, pt.y, maxX, maxY, minX, maxY) <= tolerance ||
      distPointToSegment(pt.x, pt.y, minX, maxY, minX, minY) <= tolerance
    );
  }
  // Hollow ellipse perimeter check
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = Math.max(0.005, (maxX - minX) / 2);
  const ry = Math.max(0.005, (maxY - minY) / 2);
  const normDist = Math.hypot((pt.x - cx) / rx, (pt.y - cy) / ry);
  const tolRatio = tolerance / Math.min(rx, ry);
  return Math.abs(normDist - 1) <= Math.max(0.18, tolRatio);
}

function constrainShapeEnd(
  kind: "arrow" | "rect" | "ellipse",
  start: Point,
  end: Point,
  aspectRatio: number
): Point {
  const safeAr = Math.max(0.05, aspectRatio);
  const dx = (end.x - start.x) * safeAr;
  const dy = end.y - start.y;
  if (kind === "arrow") {
    const len = Math.hypot(dx, dy);
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const ux = Math.cos(angle) / safeAr;
    const uy = Math.sin(angle);
    // Clamp scalar t so arrow keeps exact 45-degree angle even at image edges
    let maxLen = len;
    if (ux > 1e-6) maxLen = Math.min(maxLen, (1 - start.x) / ux);
    if (ux < -1e-6) maxLen = Math.min(maxLen, -start.x / ux);
    if (uy > 1e-6) maxLen = Math.min(maxLen, (1 - start.y) / uy);
    if (uy < -1e-6) maxLen = Math.min(maxLen, -start.y / uy);
    const clampedLen = Math.max(0, maxLen);
    return {
      x: clamp01(start.x + ux * clampedLen),
      y: clamp01(start.y + uy * clampedLen),
    };
  }
  const sx = Math.sign(dx || 1);
  const sy = Math.sign(dy || 1);
  const maxSideX = (sx > 0 ? 1 - start.x : start.x) * safeAr;
  const maxSideY = sy > 0 ? 1 - start.y : start.y;
  const side = Math.min(Math.max(Math.abs(dx), Math.abs(dy)), maxSideX, maxSideY);
  return {
    x: clamp01(start.x + (sx * side) / safeAr),
    y: clamp01(start.y + sy * side),
  };
}

const SIZES: Array<{ id: StrokeSize; label: string; dotPx: number; ratio: number }> = [
  { id: "sm", label: "Thin", dotPx: 4, ratio: 0.0036 },
  { id: "md", label: "Medium", dotPx: 6, ratio: 0.0068 },
  { id: "lg", label: "Thick", dotPx: 9, ratio: 0.0125 },
];

function sizeRatio(size: StrokeSize): number {
  return SIZES.find((s) => s.id === size)?.ratio ?? 0.0068;
}

function isExternalOriginUrl(src: string): boolean {
  if (!/^https?:\/\//i.test(src)) return false;
  try {
    return new URL(src).origin !== window.location.origin;
  } catch {
    return false;
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function buildAnnotatedFilename(name: string, annotated: boolean): string {
  const cleanBase = name
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  const stem = cleanBase || "image";
  return annotated ? `${stem}-annotated.png` : `${stem}.png`;
}

function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: Annotation,
  width: number,
  height: number
) {
  const refDim = Math.max(width, height, 320);
  const baseLine = Math.max(2, refDim * sizeRatio(ann.size));

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (ann.kind === "pen" || ann.kind === "highlighter") {
    if (ann.points.length === 0) {
      ctx.restore();
      return;
    }
    const isHL = ann.kind === "highlighter";
    ctx.strokeStyle = ann.color;
    ctx.fillStyle = ann.color;
    ctx.globalAlpha = isHL ? 0.36 : 1;
    ctx.lineWidth = isHL ? baseLine * 3.1 : baseLine;
    if (!isHL) {
      ctx.shadowColor = ann.color === "#111318" ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.42)";
      ctx.shadowBlur = Math.max(1.5, baseLine * 0.45);
    }

    if (ann.points.length === 1) {
      const p = ann.points[0];
      ctx.beginPath();
      ctx.arc(p.x * width, p.y * height, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(ann.points[0].x * width, ann.points[0].y * height);
      for (let i = 1; i < ann.points.length - 1; i++) {
        const curr = ann.points[i];
        const next = ann.points[i + 1];
        const midX = ((curr.x + next.x) / 2) * width;
        const midY = ((curr.y + next.y) / 2) * height;
        ctx.quadraticCurveTo(curr.x * width, curr.y * height, midX, midY);
      }
      const last = ann.points[ann.points.length - 1];
      ctx.lineTo(last.x * width, last.y * height);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (ann.kind === "rect") {
    const x1 = ann.start.x * width;
    const y1 = ann.start.y * height;
    const x2 = ann.end.x * width;
    const y2 = ann.end.y * height;
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.abs(y2 - y1);
    ctx.strokeStyle = ann.color;
    ctx.lineWidth = baseLine;
    ctx.shadowColor = ann.color === "#111318" ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)";
    ctx.shadowBlur = Math.max(1.5, baseLine * 0.45);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.restore();
    return;
  }

  if (ann.kind === "ellipse") {
    const x1 = ann.start.x * width;
    const y1 = ann.start.y * height;
    const x2 = ann.end.x * width;
    const y2 = ann.end.y * height;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const rx = Math.max(1, Math.abs(x2 - x1) / 2);
    const ry = Math.max(1, Math.abs(y2 - y1) / 2);
    ctx.strokeStyle = ann.color;
    ctx.lineWidth = baseLine;
    ctx.shadowColor = ann.color === "#111318" ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)";
    ctx.shadowBlur = Math.max(1.5, baseLine * 0.45);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (ann.kind === "arrow") {
    const x1 = ann.start.x * width;
    const y1 = ann.start.y * height;
    const x2 = ann.end.x * width;
    const y2 = ann.end.y * height;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 2) {
      ctx.restore();
      return;
    }
    const angle = Math.atan2(dy, dx);
    const headLen = Math.max(baseLine * 3.6, Math.min(len * 0.45, baseLine * 5.2));
    const headAngle = Math.PI / 6.5;

    ctx.strokeStyle = ann.color;
    ctx.fillStyle = ann.color;
    ctx.lineWidth = baseLine;
    ctx.shadowColor = ann.color === "#111318" ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)";
    ctx.shadowBlur = Math.max(1.5, baseLine * 0.45);

    const shaftEndX = x2 - Math.cos(angle) * headLen * 0.72;
    const shaftEndY = y2 - Math.sin(angle) * headLen * 0.72;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
      x2 - headLen * Math.cos(angle - headAngle),
      y2 - headLen * Math.sin(angle - headAngle)
    );
    ctx.lineTo(
      x2 - headLen * Math.cos(angle + headAngle),
      y2 - headLen * Math.sin(angle + headAngle)
    );
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }

  if (ann.kind === "text") {
    const text = ann.text.trim();
    if (!text) {
      ctx.restore();
      return;
    }
    const fontSize = Math.max(
      14,
      Math.round(refDim * (ann.size === "sm" ? 0.024 : ann.size === "lg" ? 0.044 : 0.032))
    );
    const px = ann.pos.x * width;
    const py = ann.pos.y * height;

    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    const textW = ctx.measureText(text).width;
    const clampedX = Math.max(6, Math.min(px, Math.max(6, width - textW - 8)));
    const clampedY = Math.max(fontSize * 0.65, Math.min(py, Math.max(fontSize * 0.65, height - fontSize * 0.65)));

    // High-contrast readable halo so text pops over both light and dark regions
    ctx.lineWidth = Math.max(3, fontSize * 0.18);
    ctx.strokeStyle = ann.color === "#111318" ? "rgba(255,255,255,0.92)" : "rgba(10,11,13,0.88)";
    ctx.strokeText(text, clampedX, clampedY);

    ctx.fillStyle = ann.color;
    ctx.fillText(text, clampedX, clampedY);
    ctx.restore();
  }
}

export const ImageAnnotationLightbox: React.FC<ImageAnnotationLightboxProps> = ({
  image,
  hasActiveThread,
  activeThreadTitle,
  canIterate,
  onClose,
  onIterate,
}) => {
  const galleryItems = useMemo<LightboxMediaItem[]>(() => {
    if (!image) return [];
    const list =
      image.gallery && image.gallery.length > 0 ? image.gallery : [image];
    const hasCurrent = list.some((item) => item.src === image.src);
    return hasCurrent ? list : [image, ...list];
  }, [image]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [pendingNavIndex, setPendingNavIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!image) return;
    const idx = galleryItems.findIndex((item) => item.src === image.src);
    setActiveIndex(idx >= 0 ? idx : 0);
    setPendingNavIndex(null);
  }, [image, galleryItems]);

  const activeItem: LightboxMediaItem | null =
    galleryItems[activeIndex] ?? image ?? null;
  const isVideo = activeItem?.kind === "video";
  const hasMultiple = galleryItems.length > 1;

  const [editMode, setEditMode] = useState(false);
  const [tool, setTool] = useState<AnnotationTool>("pen");
  const [color, setColor] = useState<string>("#ef4444");
  const [size, setSize] = useState<StrokeSize>("md");

  const [history, setHistory] = useState<Annotation[][]>([[]]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [draftAnn, setDraftAnn] = useState<Annotation | null>(null);

  const [textDraft, setTextDraft] = useState<{ pos: Point; value: string } | null>(null);
  const textDraftRef = useRef<{ pos: Point; value: string } | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  const [prompt, setPrompt] = useState("");
  const [target, setTarget] = useState<"same" | "new">(hasActiveThread ? "same" : "new");
  const [submitting, setSubmitting] = useState<"send" | "attach" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const [showCheckerboard, setShowCheckerboard] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [disableCorsAttr, setDisableCorsAttr] = useState(false);

  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [displaySize, setDisplaySize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [imageLoadError, setImageLoadError] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const promptInputRef = useRef<HTMLInputElement | null>(null);
  const drawingPointerIdRef = useRef<number | null>(null);
  const draftAnnRef = useRef<Annotation | null>(null);
  const historyIdxRef = useRef(0);

  useEffect(() => {
    textDraftRef.current = textDraft;
  }, [textDraft]);

  useEffect(() => {
    historyIdxRef.current = historyIdx;
  }, [historyIdx]);

  const annotations = useMemo(() => history[historyIdx] ?? [], [history, historyIdx]);
  const canUndo = historyIdx > 0;
  const canRedo = historyIdx < history.length - 1;
  const hasAnnotations = annotations.length > 0;

  // Reset per-item state ONLY when switching to a different image/video
  useEffect(() => {
    if (!activeItem) return;
    setEditMode(false);
    setHistory([[]]);
    setHistoryIdx(0);
    historyIdxRef.current = 0;
    setDraftAnn(null);
    draftAnnRef.current = null;
    setTextDraft(null);
    textDraftRef.current = null;
    setPrompt("");
    setTarget(hasActiveThread ? "same" : "new");
    setSubmitting(null);
    setError(null);
    setCopiedPath(false);
    setCopiedImage(false);
    setZoom(1);
    setConfirmDiscardOpen(false);
    setPendingNavIndex(null);
    setDisableCorsAttr(false);
    setNaturalSize(null);
    setDisplaySize({ w: 0, h: 0 });
    setImageLoadError(false);
    drawingPointerIdRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeItem?.src, activeItem?.name]);

  const requestSafeClose = useCallback(() => {
    if (submitting) return;
    if (!isVideo && (hasAnnotations || (textDraftRef.current && textDraftRef.current.value.trim()))) {
      setPendingNavIndex(null);
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [hasAnnotations, isVideo, onClose, submitting]);

  const navigateToIndex = useCallback(
    (nextRaw: number) => {
      if (submitting || galleryItems.length <= 1) return;
      const len = galleryItems.length;
      const nextIdx = ((nextRaw % len) + len) % len;
      if (nextIdx === activeIndex) return;
      if (!isVideo && (hasAnnotations || (textDraftRef.current && textDraftRef.current.value.trim()))) {
        setPendingNavIndex(nextIdx);
        setConfirmDiscardOpen(true);
        return;
      }
      setActiveIndex(nextIdx);
    },
    [activeIndex, galleryItems.length, hasAnnotations, isVideo, submitting]
  );

  const goPrev = useCallback(() => {
    navigateToIndex(activeIndex - 1);
  }, [activeIndex, navigateToIndex]);

  const goNext = useCallback(() => {
    navigateToIndex(activeIndex + 1);
  }, [activeIndex, navigateToIndex]);

  const commitAnnotation = useCallback((nextItem: Annotation) => {
    const idx = historyIdxRef.current;
    setHistory((prev) => {
      const sliced = prev.slice(0, idx + 1);
      const nextList = [...(sliced[sliced.length - 1] ?? []), nextItem];
      return [...sliced, nextList];
    });
    historyIdxRef.current = idx + 1;
    setHistoryIdx(idx + 1);
  }, []);

  const replaceAnnotations = useCallback((nextList: Annotation[]) => {
    const idx = historyIdxRef.current;
    setHistory((prev) => [...prev.slice(0, idx + 1), nextList]);
    historyIdxRef.current = idx + 1;
    setHistoryIdx(idx + 1);
  }, []);

  const handleUndo = useCallback(() => {
    setHistoryIdx((idx) => {
      const next = Math.max(0, idx - 1);
      historyIdxRef.current = next;
      return next;
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryIdx((idx) => {
      const next = Math.min(history.length - 1, idx + 1);
      historyIdxRef.current = next;
      return next;
    });
  }, [history.length]);

  const handleClear = useCallback(() => {
    if (annotations.length === 0 && !textDraftRef.current) return;
    textDraftRef.current = null;
    setTextDraft(null);
    if (annotations.length > 0) {
      replaceAnnotations([]);
    }
  }, [annotations.length, replaceAnnotations]);

  // Ref-guarded single-commit prevents pointerDown + input onBlur from double-incrementing historyIdx
  const commitTextDraft = useCallback(() => {
    const current = textDraftRef.current;
    if (!current) return;
    textDraftRef.current = null;
    setTextDraft(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    const nextAnn: Annotation = {
      id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: "text",
      color,
      size,
      pos: current.pos,
      text: trimmed,
    };
    commitAnnotation(nextAnn);
  }, [color, size, commitAnnotation]);

  // Focus text input immediately when placed
  useEffect(() => {
    if (textDraft) {
      setTimeout(() => textInputRef.current?.focus(), 10);
    }
  }, [textDraft?.pos.x, textDraft?.pos.y]);

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const eraserDragActiveRef = useRef(false);
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;

  // Track unscaled base rendered image size cleanly via ResizeObserver (dividing out active zoom prevents zoom^2 double-scaling)
  useEffect(() => {
    const imgEl = imgRef.current;
    if (!image || !imgEl) return;

    const syncSize = () => {
      const rect = imgEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const z = Math.max(0.1, zoomRef.current);
        const baseW = rect.width / z;
        const baseH = rect.height / z;
        setDisplaySize((prev) =>
          Math.abs(prev.w - baseW) < 0.75 && Math.abs(prev.h - baseH) < 0.75
            ? prev
            : { w: baseW, h: baseH }
        );
      }
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(imgEl);
    window.addEventListener("resize", syncSize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncSize);
    };
  }, [activeItem?.src, isVideo, naturalSize, editMode]);

  // Redraw crisp Retina overlay canvas scaled cleanly with zoom (razor-sharp strokes up to 400%)
  const scaledW = Math.round(displaySize.w * zoom);
  const scaledH = Math.round(displaySize.h * zoom);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || scaledW <= 0 || scaledH <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const targetW = Math.min(4096, Math.round(scaledW * dpr));
    const targetH = Math.min(4096, Math.round(scaledH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(targetW / scaledW, 0, 0, targetH / scaledH, 0, 0);
    ctx.clearRect(0, 0, scaledW, scaledH);

    for (const ann of annotations) {
      drawAnnotation(ctx, ann, scaledW, scaledH);
    }
    if (draftAnn) {
      drawAnnotation(ctx, draftAnn, scaledW, scaledH);
    }
    ctx.restore();
  }, [annotations, draftAnn, scaledW, scaledH]);

  // Keyboard shortcuts (Escape, Undo/Redo, tool keys when not typing)
  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const videoFullscreenActive = Boolean(
        document.fullscreenElement ||
          (document as Document & { webkitFullscreenElement?: Element | null })
            .webkitFullscreenElement ||
          document.querySelector('[data-video-fullscreen="true"]')
      );
      if (videoFullscreenActive) return;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
          return;
        }
        if (textDraftRef.current) {
          textDraftRef.current = null;
          setTextDraft(null);
          return;
        }
        requestSafeClose();
        return;
      }

      const active = document.activeElement;
      const isTyping =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLElement && active.isContentEditable);

      const mod = e.metaKey || e.ctrlKey;
      if (editMode && mod && !isTyping && (e.key.toLowerCase() === "z" || e.code === "KeyZ")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (editMode && mod && !isTyping && (e.key.toLowerCase() === "y" || e.code === "KeyY")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        handleRedo();
        return;
      }

      if (!mod && !e.altKey && !isTyping) {
        const insideVideoSlider =
          active instanceof HTMLElement && Boolean(active.closest('[role="slider"]'));
        if (hasMultiple && !confirmDiscardOpen && !insideVideoSlider) {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            e.stopImmediatePropagation();
            goPrev();
            return;
          }
          if (e.key === "ArrowRight") {
            e.preventDefault();
            e.stopImmediatePropagation();
            goNext();
            return;
          }
        }
        if (!isVideo && (e.key === "+" || e.key === "=")) {
          e.preventDefault();
          setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))));
          return;
        }
        if (!isVideo && e.key === "-") {
          e.preventDefault();
          setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))));
          return;
        }
        if (!isVideo && e.key === "0") {
          e.preventDefault();
          setZoom(1);
          return;
        }
        if (!isVideo && editMode) {
          const key = e.key.toLowerCase();
          const matched = TOOLS.find((t) => t.shortcut.toLowerCase() === key);
          if (matched) {
            e.preventDefault();
            setTool(matched.id);
          }
        }
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [image, isVideo, editMode, hasMultiple, confirmDiscardOpen, requestSafeClose, handleUndo, handleRedo, goPrev, goNext]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: clamp01((e.clientX - rect.left) / Math.max(rect.width, 1)),
      y: clamp01((e.clientY - rect.top) / Math.max(rect.height, 1)),
    };
  };

  const eraseAtPoint = (pt: Point) => {
    const current = annotationsRef.current;
    for (let i = current.length - 1; i >= 0; i--) {
      if (hitTestAnnotation(current[i], pt)) {
        const next = current.filter((_, idx) => idx !== i);
        annotationsRef.current = next;
        replaceAnnotations(next);
        return true;
      }
    }
    return false;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editMode || e.button !== 0 || submitting || imageLoadError) return;
    e.stopPropagation();
    // Prevent canvas mousedown/pointerdown from firing a delayed blur on an active text input after we create a new draft
    e.preventDefault();

    if (textDraftRef.current) {
      commitTextDraft();
    }

    const pt = getNormalizedPoint(e);

    if (tool === "eraser") {
      e.currentTarget.setPointerCapture(e.pointerId);
      drawingPointerIdRef.current = e.pointerId;
      eraserDragActiveRef.current = true;
      eraseAtPoint(pt);
      return;
    }

    if (tool === "text") {
      const nextDraftText = { pos: pt, value: "" };
      textDraftRef.current = nextDraftText;
      setTextDraft(nextDraftText);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    drawingPointerIdRef.current = e.pointerId;
    const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const nextDraft: Annotation =
      tool === "pen" || tool === "highlighter"
        ? { id, kind: tool, color, size, points: [pt] }
        : { id, kind: tool, color, size, start: pt, end: pt };

    draftAnnRef.current = nextDraft;
    setDraftAnn(nextDraft);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerIdRef.current !== e.pointerId) return;
    const pt = getNormalizedPoint(e);
    if (eraserDragActiveRef.current) {
      eraseAtPoint(pt);
      return;
    }
    if (!draftAnnRef.current) return;
    const cur = draftAnnRef.current;

    if (cur.kind === "pen" || cur.kind === "highlighter") {
      if (e.shiftKey && cur.points.length >= 1) {
        // Hold Shift to snap pen/highlighter into a clean straight line
        const updated: Annotation = { ...cur, points: [cur.points[0], pt] };
        draftAnnRef.current = updated;
        setDraftAnn(updated);
        return;
      }
      const last = cur.points[cur.points.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.0018) return;
      const updated: Annotation = { ...cur, points: [...cur.points, pt] };
      draftAnnRef.current = updated;
      setDraftAnn(updated);
    } else if (cur.kind === "arrow" || cur.kind === "rect" || cur.kind === "ellipse") {
      const aspectRatio = displaySize.h > 0 ? displaySize.w / displaySize.h : 1;
      const nextEnd = e.shiftKey ? constrainShapeEnd(cur.kind, cur.start, pt, aspectRatio) : pt;
      const updated: Annotation = { ...cur, end: nextEnd };
      draftAnnRef.current = updated;
      setDraftAnn(updated);
    }
  };

  const finishPointerStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerIdRef.current !== e.pointerId) return;
    drawingPointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
    if (eraserDragActiveRef.current) {
      eraserDragActiveRef.current = false;
      return;
    }

    const finished = draftAnnRef.current;
    draftAnnRef.current = null;
    setDraftAnn(null);
    if (!finished) return;

    // Ignore accidental zero-size clicks on shape tools
    if (
      (finished.kind === "arrow" || finished.kind === "rect" || finished.kind === "ellipse") &&
      Math.hypot(finished.end.x - finished.start.x, finished.end.y - finished.start.y) < 0.006
    ) {
      return;
    }
    commitAnnotation(finished);
  };

  const exportCompositedFile = useCallback(
    async (allAnnotations: Annotation[], forcePng = false): Promise<File> => {
      if (!activeItem) throw new Error("No image loaded.");
      const imgEl = imgRef.current;
      const filename = buildAnnotatedFilename(activeItem.name, allAnnotations.length > 0);

      // If untouched and no annotations (and caller doesn't require PNG encoding), fetch original blob directly when same-origin
      if (!forcePng && allAnnotations.length === 0 && !isExternalOriginUrl(activeItem.src)) {
        try {
          const resp = await fetch(activeItem.src);
          if (resp.ok) {
            const blob = await resp.blob();
            const extType = blob.type || "image/png";
            const origName = activeItem.name.replace(/^.*[\\/]/, "") || filename;
            return new File([blob], origName, { type: extType });
          }
        } catch {
          // Fall through to canvas export
        }
      }

      if (!imgEl || !imgEl.complete || imgEl.naturalWidth === 0) {
        throw new Error("Image is still loading. Try again in a moment.");
      }

      const maxEdge = 2400;
      const scale = Math.min(1, maxEdge / Math.max(imgEl.naturalWidth, imgEl.naturalHeight));
      const outW = Math.max(1, Math.round(imgEl.naturalWidth * scale));
      const outH = Math.max(1, Math.round(imgEl.naturalHeight * scale));

      const offscreen = document.createElement("canvas");
      offscreen.width = outW;
      offscreen.height = outH;
      const ctx = offscreen.getContext("2d");
      if (!ctx) throw new Error("Canvas rendering unavailable.");

      ctx.drawImage(imgEl, 0, 0, outW, outH);
      for (const ann of allAnnotations) {
        drawAnnotation(ctx, ann, outW, outH);
      }

      const blob = await new Promise<Blob | null>((resolve, reject) => {
        try {
          offscreen.toBlob((b) => resolve(b), "image/png");
        } catch (err) {
          reject(err);
        }
      });

      if (!blob) {
        throw new Error("Could not export annotated image (cross-origin restriction).");
      }
      return new File([blob], filename, { type: "image/png" });
    },
    [activeItem]
  );

  const handleDownload = async () => {
    if (!activeItem) return;
    if (isVideo || !hasAnnotations) {
      const a = document.createElement("a");
      a.href = activeItem.downloadUrl || activeItem.src;
      a.download = activeItem.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    try {
      const file = await exportCompositedFile(annotations);
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export image.");
    }
  };

  const handleCopyPngToClipboard = async () => {
    if (!activeItem || isVideo) return;
    setError(null);
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        // Pass the Promise<Blob> directly inside ClipboardItem synchronously so Safari / macOS WKWebView preserves user activation
        const pngPromise = exportCompositedFile(annotations, true);
        await navigator.clipboard.write([new ClipboardItem({ "image/png": pngPromise })]);
        setCopiedImage(true);
        setTimeout(() => setCopiedImage(false), 1600);
      } else {
        setError("Image clipboard copy is not supported in this browser. Use Save PNG instead.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not copy PNG to clipboard.");
    }
  };

  const handleSubmitIteration = async (mode: "send" | "attach") => {
    if (!activeItem || isVideo || !canIterate || submitting) return;

    // Include any uncommitted text box seamlessly
    let effectiveAnnotations = annotations;
    if (textDraft && textDraft.value.trim()) {
      const committed: Annotation = {
        id: `txt-${Date.now()}`,
        kind: "text",
        color,
        size,
        pos: textDraft.pos,
        text: textDraft.value.trim(),
      };
      effectiveAnnotations = [...annotations, committed];
      textDraftRef.current = null;
      setTextDraft(null);
      const nextIdx = historyIdxRef.current + 1;
      historyIdxRef.current = nextIdx;
      setHistory((prev) => [...prev.slice(0, nextIdx), effectiveAnnotations]);
      setHistoryIdx(nextIdx);
    }

    const trimmedPrompt = prompt.trim();
    if (mode === "send" && !trimmedPrompt && effectiveAnnotations.length === 0) {
      promptInputRef.current?.focus();
      setError("Draw on the image or describe what you want to change.");
      return;
    }

    setError(null);
    setSubmitting(mode);
    try {
      const file = await exportCompositedFile(effectiveAnnotations);
      await onIterate({
        file,
        prompt: trimmedPrompt,
        target: hasActiveThread ? target : "new",
        mode,
        hasAnnotations: effectiveAnnotations.length > 0,
        sourceName: activeItem.name,
        sourceLocalPath: activeItem.localPath,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not prepare annotated image.");
    } finally {
      setSubmitting(null);
    }
  };

  const backdropMouseDownRef = useRef(false);

  if (!image || !activeItem) return null;

  const effectiveTarget: "same" | "new" = hasActiveThread ? target : "new";
  const externalOrigin = isExternalOriginUrl(activeItem.src);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Inspect ${isVideo ? "video" : "image"} ${activeItem.name}`}
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          requestSafeClose();
        }
        backdropMouseDownRef.current = false;
      }}
      className="fixed inset-0 z-[95] bg-black/82 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1160px] max-h-[92vh] flex flex-col rounded-2xl overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Top bar: single non-wrapping row with close button always pinned top-right */}
        <div className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--code-header)] flex items-center justify-between gap-3 flex-nowrap shrink-0">
          {/* Left: gallery counter + file title + dimensions/kind */}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {hasMultiple && (
              <span
                data-lightbox-counter="true"
                className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] font-mono tabular-nums text-[var(--ink-secondary)] shrink-0"
              >
                {activeIndex + 1} / {galleryItems.length}
              </span>
            )}
            {isVideo && <Film className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />}
            <span
              title={activeItem.localPath || activeItem.name}
              className="text-[12.5px] font-medium font-mono text-[var(--ink)] truncate"
            >
              {activeItem.name}
            </span>
            {!isVideo && naturalSize && (
              <span className="text-[10.5px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
                {naturalSize.w}×{naturalSize.h}
              </span>
            )}
          </div>

          {/* Right: compact preview controls + Edit toggle + top-right Close */}
          <div className="flex items-center gap-1.5 shrink-0">
            {hasMultiple && (
              <div className="inline-flex items-center rounded-md bg-[var(--bg-canvas)]/80 border border-[var(--border)] p-0.5">
                <button
                  type="button"
                  title="Previous (Left Arrow)"
                  aria-label="Previous media"
                  onClick={goPrev}
                  className="w-6 h-6 rounded inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Next (Right Arrow)"
                  aria-label="Next media"
                  onClick={goNext}
                  className="w-6 h-6 rounded inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {!isVideo && (
              <>
                <div className="inline-flex items-center rounded-md bg-[var(--bg-canvas)]/80 border border-[var(--border)] p-0.5">
                  <button
                    type="button"
                    title="Zoom out (-)"
                    aria-label="Zoom out"
                    onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                    className="w-6 h-6 rounded inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="Reset zoom to Fit (0)"
                    onClick={() => setZoom(1)}
                    className="px-1.5 h-6 text-[10.5px] font-mono tabular-nums text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    title="Zoom in (+)"
                    aria-label="Zoom in"
                    onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                    className="w-6 h-6 rounded inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <ZoomIn className="w-3 h-3" />
                  </button>
                </div>

                <button
                  type="button"
                  data-lightbox-edit-toggle="true"
                  aria-pressed={editMode}
                  onClick={() => {
                    if (editMode && textDraft) commitTextDraft();
                    setEditMode((v) => !v);
                  }}
                  title={editMode ? "Return to clean preview" : "Annotate and iterate on this image"}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium border cursor-pointer transition-colors ${
                    editMode
                      ? "bg-[var(--action-bg)] text-[var(--action-fg)] border-transparent"
                      : "bg-[var(--bg-canvas)]/80 hover:bg-[var(--bg-subtle-hover)] border-[var(--border)] text-[var(--ink)]"
                  }`}
                >
                  <Pen className="w-3 h-3" />
                  <span>{editMode ? "Done" : "Edit"}</span>
                  {!editMode && hasAnnotations && (
                    <span className="px-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent-ink)] text-[10px] font-mono">
                      {annotations.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  title="Copy image PNG to clipboard"
                  aria-label="Copy PNG"
                  onClick={() => void handleCopyPngToClipboard()}
                  className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                >
                  {copiedImage ? (
                    <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                  ) : (
                    <ClipboardCopy className="w-3.5 h-3.5" />
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              title={
                isVideo
                  ? "Download video"
                  : hasAnnotations
                    ? "Download annotated PNG"
                    : "Download image"
              }
              aria-label={isVideo ? "Download video" : hasAnnotations ? "Save PNG" : "Download image"}
              onClick={() => void handleDownload()}
              className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
            </button>

            <span aria-hidden="true" className="h-4 w-px bg-[var(--border)] mx-0.5" />

            <button
              type="button"
              aria-label="Close preview"
              title="Close (Esc)"
              onClick={requestSafeClose}
              className="w-7 h-7 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] flex items-center justify-center cursor-pointer transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Dedicated annotation toolbar row: shown only when Edit mode is toggled on for images */}
        {!isVideo && editMode && (
          <div
            data-lightbox-edit-toolbar="true"
            className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--bg-surface)] flex items-center justify-between gap-2 flex-wrap shrink-0"
          >
            <div className="flex items-center gap-1.5 flex-wrap">
              {/* Drawing tools */}
              <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-canvas)]/80 border border-[var(--border)] p-0.5">
                {TOOLS.map((t) => {
                  const Icon = t.icon;
                  const active = tool === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      title={`${t.label} (${t.shortcut})`}
                      aria-label={t.label}
                      aria-pressed={active}
                      onClick={() => {
                        if (textDraft) commitTextDraft();
                        setTool(t.id);
                      }}
                      className={`w-7 h-7 rounded-md inline-flex items-center justify-center cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--action-bg)] text-[var(--action-fg)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}
              </div>

              {/* Color swatches */}
              <div className="inline-flex items-center gap-1.5 px-2 h-8 rounded-lg bg-[var(--bg-canvas)]/80 border border-[var(--border)]">
                {COLORS.map((c) => {
                  const active = color === c.value;
                  return (
                    <button
                      key={c.value}
                      type="button"
                      title={c.label}
                      aria-label={`Color ${c.label}`}
                      aria-pressed={active}
                      onClick={() => setColor(c.value)}
                      className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                        active
                          ? "scale-115 ring-2 ring-[var(--ink)] ring-offset-1 ring-offset-[var(--bg-canvas)]"
                          : "hover:scale-110"
                      }`}
                      style={{
                        backgroundColor: c.value,
                        boxShadow:
                          c.value === "#111318"
                            ? "inset 0 0 0 1px rgba(255,255,255,0.35)"
                            : c.value === "#ffffff"
                              ? "inset 0 0 0 1px rgba(0,0,0,0.22)"
                              : undefined,
                      }}
                    />
                  );
                })}
              </div>

              {/* Stroke widths */}
              <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-canvas)]/80 border border-[var(--border)] p-0.5">
                {SIZES.map((s) => {
                  const active = size === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      title={`${s.label} stroke`}
                      aria-label={`${s.label} stroke`}
                      aria-pressed={active}
                      onClick={() => setSize(s.id)}
                      className={`w-6 h-7 rounded-md inline-flex items-center justify-center cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <span
                        className="rounded-full bg-current block"
                        style={{ width: s.dotPx, height: s.dotPx }}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Undo / Redo / Clear */}
              <div className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  title="Undo (Cmd+Z)"
                  aria-label="Undo"
                  disabled={!canUndo}
                  onClick={handleUndo}
                  className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Redo (Cmd+Shift+Z)"
                  aria-label="Redo"
                  disabled={!canRedo}
                  onClick={handleRedo}
                  className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Clear annotations"
                  aria-label="Clear annotations"
                  disabled={!hasAnnotations && !textDraft}
                  onClick={handleClear}
                  className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                title="Toggle transparency checkerboard"
                aria-label="Toggle transparency checkerboard"
                aria-pressed={showCheckerboard}
                onClick={() => setShowCheckerboard((v) => !v)}
                className={`w-7 h-7 rounded-md inline-flex items-center justify-center cursor-pointer transition-colors ${
                  showCheckerboard
                    ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)]"
                }`}
              >
                <Grid2x2 className="w-3.5 h-3.5" />
              </button>
              {activeItem.localPath && (
                <button
                  type="button"
                  title="Copy file path"
                  onClick={() => {
                    void safeCopyText(activeItem.localPath!).then((ok) => {
                      if (ok) {
                        setCopiedPath(true);
                        setTimeout(() => setCopiedPath(false), 1400);
                      }
                    });
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer transition-colors"
                >
                  {copiedPath ? (
                    <Check className="w-3 h-3 text-[var(--success)]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedPath ? "Copied" : "Copy path"}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Center interactive media stage (photo or video) with Prev/Next navigation */}
        <div
          className={`relative flex-1 min-h-[260px] bg-[var(--bg-app)] flex py-4 overflow-auto select-none ${
            hasMultiple ? "px-14" : "px-4"
          }`}
        >
          {hasMultiple && (
            <>
              <button
                type="button"
                data-lightbox-prev="true"
                aria-label="Previous item"
                title="Previous (Left Arrow)"
                onClick={goPrev}
                className="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 text-white shadow-lg flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                data-lightbox-next="true"
                aria-label="Next item"
                title="Next (Right Arrow)"
                onClick={goNext}
                className="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 text-white shadow-lg flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          {isVideo ? (
            <div className="m-auto w-full max-w-[960px] rounded-xl overflow-hidden border border-[var(--border)] bg-[#09090b] shadow-lg">
              <CustomVideoPlayer
                key={activeItem.src}
                src={activeItem.src}
                poster={activeItem.posterUrl ?? undefined}
                captionsUrl={activeItem.captionsUrl ?? undefined}
                title={activeItem.name}
                ariaLabel={activeItem.name}
                downloadUrl={activeItem.downloadUrl}
                maxHeightClass="max-h-[70vh]"
              />
            </div>
          ) : imageLoadError ? (
            <div className="m-auto text-xs text-[var(--ink-muted)] py-16">
              Could not load image preview.
            </div>
          ) : (
            <div
              className="relative m-auto shrink-0 rounded-lg"
              style={{
                width: scaledW > 0 ? `${scaledW}px` : undefined,
                height: scaledH > 0 ? `${scaledH}px` : undefined,
                backgroundImage: showCheckerboard
                  ? "linear-gradient(45deg, rgba(128,128,128,0.22) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.22) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.22) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.22) 75%)"
                  : undefined,
                backgroundSize: showCheckerboard ? "16px 16px" : undefined,
                backgroundPosition: showCheckerboard ? "0 0, 0 8px, 8px -8px, -8px 0px" : undefined,
              }}
            >
              {externalOrigin && disableCorsAttr && editMode && (
                <div className="mb-2 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/30 text-[11px] text-amber-200 text-center">
                  External image host blocks cross-origin canvas export. Preview works, but exporting drawn annotations requires downloading locally first.
                </div>
              )}
              <img
                ref={imgRef}
                src={activeItem.src}
                alt={activeItem.name}
                crossOrigin={externalOrigin && !disableCorsAttr ? "anonymous" : undefined}
                referrerPolicy="no-referrer"
                draggable={false}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
                  const rect = el.getBoundingClientRect();
                  const z = Math.max(0.1, zoomRef.current);
                  setDisplaySize({ w: rect.width / z, h: rect.height / z });
                }}
                onError={() => {
                  if (externalOrigin && !disableCorsAttr) {
                    setDisableCorsAttr(true);
                  } else {
                    setImageLoadError(true);
                  }
                }}
                style={
                  scaledW > 0 && scaledH > 0
                    ? { width: `${scaledW}px`, height: `${scaledH}px` }
                    : undefined
                }
                className={`${
                  scaledW === 0 ? "max-w-full max-h-[70vh]" : ""
                } object-contain rounded-lg block pointer-events-none`}
              />

              {scaledW > 0 && scaledH > 0 && (
                <canvas
                  ref={canvasRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finishPointerStroke}
                  onPointerCancel={finishPointerStroke}
                  style={{
                    width: `${scaledW}px`,
                    height: `${scaledH}px`,
                    touchAction: editMode ? "none" : "auto",
                  }}
                  className={`absolute inset-0 rounded-lg ${
                    !editMode
                      ? "pointer-events-none"
                      : tool === "text"
                        ? "cursor-text"
                        : tool === "eraser"
                          ? "cursor-cell"
                          : "cursor-crosshair"
                  }`}
                />
              )}

              {/* Inline text annotation input */}
              {textDraft && displaySize.w > 0 && displaySize.h > 0 && (
                <div
                  style={{
                    left: `${Math.min(Math.max(textDraft.pos.x * 100, 4), 76)}%`,
                    top: `${Math.min(Math.max(textDraft.pos.y * 100, 6), 92)}%`,
                  }}
                  className="absolute -translate-y-1/2 z-10"
                >
                  <input
                    ref={textInputRef}
                    type="text"
                    value={textDraft.value}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTextDraft((cur) => {
                        const next = cur ? { ...cur, value: val } : null;
                        textDraftRef.current = next;
                        return next;
                      });
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitTextDraft();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        textDraftRef.current = null;
                        setTextDraft(null);
                      }
                    }}
                    onBlur={commitTextDraft}
                    placeholder="Type label..."
                    className={`h-7 px-2 rounded-md border text-[12px] font-semibold outline-none shadow-lg min-w-[130px] ${
                      color === "#111318"
                        ? "bg-white/95 border-black/30"
                        : "bg-black/85 border-white/30"
                    }`}
                    style={{ color }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Subtle hint only while in Edit mode before any annotation is drawn */}
          {!isVideo && editMode && !hasAnnotations && !textDraft && !imageLoadError && naturalSize && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full bg-black/65 border border-white/10 text-[11px] text-zinc-300">
              Draw directly on the image to mark up changes (hold Shift for straight lines/squares)
            </div>
          )}

          {/* Unsaved annotations close guard */}
          {confirmDiscardOpen && (
            <div className="absolute inset-0 z-20 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4">
              <div className="w-full max-w-xs rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 shadow-2xl space-y-3">
                <div className="text-[13px] font-semibold text-[var(--ink)]">
                  Discard unsaved markup?
                </div>
                <p className="text-[12px] text-[var(--ink-secondary)]">
                  {annotations.length > 0
                    ? `You have ${annotations.length} annotation${annotations.length === 1 ? "" : "s"} on this image. Closing now will discard them.`
                    : "You have an unsaved text label on this image. Closing now will discard it."}
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDiscardOpen(false);
                      setPendingNavIndex(null);
                    }}
                    className="h-7 px-2.5 rounded-md border border-[var(--border)] text-[11.5px] text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDiscardOpen(false);
                      if (pendingNavIndex !== null) {
                        const targetIdx = pendingNavIndex;
                        setPendingNavIndex(null);
                        setActiveIndex(targetIdx);
                      } else {
                        onClose();
                      }
                    }}
                    className="h-7 px-2.5 rounded-md bg-[var(--danger-solid)] text-white text-[11.5px] font-medium hover:opacity-90 cursor-pointer"
                  >
                    {pendingNavIndex !== null ? "Discard & switch" : "Discard & close"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Global lightbox error banner (visible even when no project is open to iterate) */}
        {error && (
          <div
            role="alert"
            className="px-4 py-1.5 border-t border-[var(--danger)]/25 bg-[var(--danger-soft)] text-[11.5px] text-[var(--danger)] flex items-center justify-between gap-2"
          >
            <span>{error}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setError(null)}
              className="opacity-75 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Bottom iteration bar: shown only in Edit mode for images (or when user already drew annotations) */}
        {!isVideo && canIterate && (editMode || hasAnnotations) && (
          <div className="px-3.5 py-2.5 border-t border-[var(--border)] bg-[var(--bg-surface)] space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
              <div className="flex-1 min-w-[220px] flex items-center gap-2 h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] focus-within:border-[var(--border-strong)] transition-colors">
                {hasAnnotations && (
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[var(--ink-secondary)] shrink-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    {annotations.length}
                  </span>
                )}
                <input
                  ref={promptInputRef}
                  type="text"
                  value={prompt}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    if (error) setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSubmitIteration("send");
                    }
                  }}
                  placeholder={
                    hasAnnotations
                      ? "Describe what to change in the marked areas..."
                      : "Describe how to iterate on this image..."
                  }
                  disabled={Boolean(submitting)}
                  className="w-full bg-transparent text-[12.5px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] outline-none"
                />
              </div>

              {/* Same chat / New chat destination switch */}
              <div
                role="group"
                aria-label="Iteration target"
                className="inline-flex items-center rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] p-0.5 shrink-0"
              >
                <button
                  type="button"
                  disabled={!hasActiveThread || Boolean(submitting)}
                  title={
                    hasActiveThread
                      ? activeThreadTitle
                        ? `Iterate in "${activeThreadTitle}"`
                        : "Iterate in current chat"
                      : "No active chat in this project"
                  }
                  onClick={() => setTarget("same")}
                  className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
                    effectiveTarget === "same"
                      ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  Same chat
                </button>
                <button
                  type="button"
                  disabled={Boolean(submitting)}
                  title="Start a fresh chat with this annotated image"
                  onClick={() => setTarget("new")}
                  className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
                    effectiveTarget === "new"
                      ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  New chat
                </button>
              </div>

              {/* Stage in composer without auto-sending */}
              <button
                type="button"
                disabled={Boolean(submitting) || imageLoadError}
                title={
                  effectiveTarget === "new"
                    ? "Attach to a new chat draft"
                    : "Attach to current chat composer"
                }
                onClick={() => void handleSubmitIteration("attach")}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)] text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] disabled:opacity-40 cursor-pointer transition-colors shrink-0"
              >
                {submitting === "attach" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Paperclip className="w-3.5 h-3.5" />
                )}
                <span>Attach</span>
              </button>

              {/* Primary Iterate & Send action */}
              <button
                type="button"
                disabled={Boolean(submitting) || imageLoadError}
                onClick={() => void handleSubmitIteration("send")}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 text-[12px] font-medium disabled:opacity-40 cursor-pointer transition-opacity shrink-0"
              >
                {submitting === "send" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowUp className="w-3.5 h-3.5 stroke-[2.25]" />
                )}
                <span>Iterate</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
