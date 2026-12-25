export type TrackpadHapticStyle = "alignment" | "levelChange" | "generic";

interface WebKitHapticWindow extends Window {
  webkit?: {
    messageHandlers?: {
      bldyWindow?: {
        postMessage: (payload: Record<string, unknown>) => void;
      };
    };
  };
}

/**
 * Fires native macOS Force Touch trackpad haptic feedback when running inside SpruceFable.app,
 * falling back to navigator.vibrate on touch hardware when available.
 */
export function triggerTrackpadHaptic(
  style: TrackpadHapticStyle = "alignment",
  options?: { doublePulse?: boolean }
): void {
  if (typeof window === "undefined") return;
  try {
    const handler = (window as WebKitHapticWindow).webkit?.messageHandlers?.bldyWindow;
    if (handler) {
      handler.postMessage({
        action: "haptic",
        style,
        ...(options?.doublePulse ? { doublePulse: true } : {}),
      });
      return;
    }
  } catch {
    // Ignore bridge errors on older binaries or non-WKWebView hosts
  }

  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      if (options?.doublePulse) {
        navigator.vibrate([12, 35, 16]);
      } else if (style === "generic") {
        navigator.vibrate(18);
      } else if (style === "levelChange") {
        navigator.vibrate(10);
      } else {
        navigator.vibrate(6);
      }
    }
  } catch {
    // Ignore vibration permission blocks
  }
}
