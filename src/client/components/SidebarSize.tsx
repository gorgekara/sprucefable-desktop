import React, { createContext, useContext, useEffect, useRef, useState } from "react";

const key = "bldy_sidebar_width_v1";
const initial = 256;
const minimum = 220;
const maximum = 480;

export function sidebarLimit(viewport: number, panel: "btw" | "inspector" | null) {
  // Below lg, the right panels float over the workspace.
  const reserve = viewport < 1024 || !panel ? 460
    : panel === "btw" ? 420 + (viewport >= 1280 ? 440 : 380) : 330 + 460;
  return Math.max(minimum, Math.min(maximum, viewport - reserve));
}

function loadWidth() {
  try {
    const value = Number(localStorage.getItem(key));
    if (Number.isInteger(value) && value >= minimum && value <= maximum) return value;
  } catch { /* Storage may be disabled. */ }
  return initial;
}

const Size = createContext({ width: initial, limit: maximum, setWidth: (_width: number) => {} });
export const useSidebarSize = () => useContext(Size);

export function SidebarSize({ open, panel, children }: React.PropsWithChildren<{
  open: boolean;
  panel: Parameters<typeof sidebarLimit>[1];
}>) {
  const [preferred, setWidth] = useState(loadWidth);
  const [viewport, setViewport] = useState(() => window.innerWidth);
  useEffect(() => {
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const limit = sidebarLimit(viewport, panel);
  const width = open ? Math.min(preferred, limit) : 0;
  const value = React.useMemo(() => ({ width, limit, setWidth }), [width, limit]);
  return <Size.Provider value={value}>{children}</Size.Provider>;
}

export function SidebarGrip() {
  const { width, limit, setWidth } = useSidebarSize();
  const drag = useRef<{ id: number; x: number; start: number } | null>(null);
  const clamp = (n: number) => Math.max(minimum, Math.min(limit, Math.round(n)));
  function save(n: number, reset = false) {
    const next = reset ? initial : clamp(n);
    setWidth(next);
    try { localStorage.setItem(key, String(next)); } catch { /* Keep the session width. */ }
  }
  return (
    <div
      role="separator" aria-orientation="vertical" aria-label="Resize left sidebar"
      aria-controls="workspace-navigation" aria-valuemin={minimum} aria-valuemax={limit}
      aria-valuenow={width} aria-valuetext={width + " pixels"} tabIndex={0}
      title="Drag or use arrow keys to resize. Double-click to reset."
      data-no-window-drag
      className="absolute inset-y-0 right-0 w-2 z-10 touch-none cursor-ew-resize hover:bg-[var(--accent)]/35 active:bg-[var(--accent)]/50 focus-visible:bg-[var(--accent)]/50"
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, start: width, x: e.clientX };
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (d?.id === e.pointerId) setWidth(clamp(d.start + e.clientX - d.x));
      }}
      onPointerUp={e => {
        const d = drag.current;
        if (d?.id !== e.pointerId) return;
        drag.current = null;
        if (e.clientX !== d.x) save(d.start + e.clientX - d.x);
      }}
      onLostPointerCapture={e => {
        if (drag.current?.id === e.pointerId) {
          drag.current = null;
          setWidth(loadWidth());
        }
      }}
      onDoubleClick={() => save(initial, true)}
      onKeyDown={e => {
        const step = e.shiftKey ? 32 : 8;
        switch (e.key) {
          case "ArrowLeft": save(width - step); break;
          case "ArrowRight": save(width + step); break;
          case "Home": save(minimum); break;
          case "End": save(limit); break;
          case "Enter": save(initial, true); break;
          default: return;
        }
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}
