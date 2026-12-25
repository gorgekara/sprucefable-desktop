import React from "react";

interface WebKitBridge {
  messageHandlers?: {
    bldyWindow?: {
      postMessage: (body: { action: "drag" | "zoom" }) => void;
    };
  };
}

function postMacWindowAction(action: "drag" | "zoom"): void {
  const wk = (window as unknown as { webkit?: WebKitBridge }).webkit;
  wk?.messageHandlers?.bldyWindow?.postMessage({ action });
}

function hasMacWindowBridge(): boolean {
  const wk = (window as unknown as { webkit?: WebKitBridge }).webkit;
  return Boolean(wk?.messageHandlers?.bldyWindow?.postMessage);
}

function isEditableOrPopoverTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [role='listbox'], [role='option'], [role='dialog'], [role='menu'], [contenteditable='true'], [data-no-window-drag]"
    )
  );
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "button, a, input, textarea, select, [role='button'], [role='tab'], [role='menuitem'], [role='listbox'], [role='option'], [role='dialog'], [role='menu'], [contenteditable='true'], [data-no-window-drag]"
    )
  );
}

function isScrollbarClick(e: React.MouseEvent): boolean {
  if (!(e.target instanceof HTMLElement)) return false;
  let el: HTMLElement | null = e.target;
  while (el) {
    if (el.scrollHeight > el.clientHeight) {
      const rect = el.getBoundingClientRect();
      // Account for both classic scrollbars and macOS overlay scrollbars (rightmost 14px gutter)
      if (e.clientX >= rect.left + el.clientWidth || e.clientX >= rect.right - 14) {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

export function handleMacTitlebarMouseDown(e: React.MouseEvent): void {
  if (e.button !== 0 || e.detail > 1) return;
  if (isInteractiveTarget(e.target) || isScrollbarClick(e)) return;
  postMacWindowAction("drag");
}

/**
 * Allows dragging the native macOS window from anywhere on the left sidebar:
 * - Immediate window drag on non-interactive sidebar surfaces (header, empty space, dividers, labels).
 * - Drag-threshold (5px) window drag even if starting on a sidebar button or thread item,
 *   while preserving normal clicks and double-clicks cleanly.
 */
export function handleMacSidebarMouseDown(e: React.MouseEvent): void {
  if (e.button !== 0 || e.detail > 1) return;
  if (!hasMacWindowBridge()) return;
  if (isEditableOrPopoverTarget(e.target) || isScrollbarClick(e)) return;

  if (!isInteractiveTarget(e.target)) {
    postMacWindowAction("drag");
    return;
  }

  const startX = e.clientX;
  const startY = e.clientY;
  const DRAG_THRESHOLD_PX = 5;

  const cleanup = () => {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("mouseup", cleanup, true);
    window.removeEventListener("blur", cleanup);
  };

  const onMove = (ev: MouseEvent) => {
    if ((ev.buttons & 1) === 0) {
      cleanup();
      return;
    }
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;

    cleanup();
    // Prevent releasing a short drag from triggering a stray click, while auto-expiring via pointermove/timeout
    // since AppKit's performDrag consumes native mouseup without firing DOM mouseup in WKWebView.
    let armed = true;
    const clearSuppress = () => {
      if (!armed) return;
      armed = false;
      window.removeEventListener("click", suppressClick, true);
      window.removeEventListener("mousedown", clearSuppress, true);
      window.removeEventListener("mouseup", onMouseUp, true);
    };
    const suppressClick = (clickEvent: MouseEvent) => {
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
      clearSuppress();
    };
    const onMouseUp = () => {
      window.setTimeout(clearSuppress, 60);
    };
    window.addEventListener("click", suppressClick, { capture: true, once: true });
    // Any subsequent fresh mousedown immediately disarms suppressClick so the next real click is NEVER swallowed
    window.addEventListener("mousedown", clearSuppress, { capture: true, once: true });
    window.addEventListener("mouseup", onMouseUp, { capture: true, once: true });
    window.setTimeout(clearSuppress, 450);
    postMacWindowAction("drag");
  };

  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("mouseup", cleanup, true);
  window.addEventListener("blur", cleanup);
}

export function handleMacTitlebarDoubleClick(e: React.MouseEvent): void {
  if (isInteractiveTarget(e.target)) return;
  postMacWindowAction("zoom");
}
