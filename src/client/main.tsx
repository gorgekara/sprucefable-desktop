import { workspace } from "./startup";
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { applyThemeConfig, loadThemeConfig } from "./lib/themes";
import "./index.css";

// Apply saved theme tokens synchronously before first paint to avoid flicker
applyThemeConfig(loadThemeConfig());

function reportClientError(source: string, message: string, stack?: string): void {
  try {
    void fetch("/api/client-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        source,
        message,
        stack: stack ?? "",
        url: window.location.href,
      }),
    }).catch(() => undefined);
  } catch {
    // ignore reporting failures
  }
}

window.addEventListener("error", (ev) => {
  const err = ev.error as Error | undefined;
  reportClientError(
    "window.error",
    err?.message || ev.message || "Unhandled script error",
    err?.stack
  );
});

window.addEventListener("unhandledrejection", (ev) => {
  const reason = ev.reason;
  const msg = reason instanceof Error ? reason.message : String(reason ?? "Unhandled rejection");
  const stack = reason instanceof Error ? reason.stack : undefined;
  reportClientError("window.unhandledrejection", msg, stack);
});

// Only reload stale assets if the failure reaches the application boundary.
// Dialogs handle their own load errors without interrupting the workspace.
const preloadErrors = new WeakSet<Error>();
window.addEventListener("vite:preloadError", (event) => {
  if ("payload" in event && event.payload instanceof Error) preloadErrors.add(event.payload);
});

function recoverPreloadError() {
  const key = "bldy_preload_reload_ts";
  const last = Number(sessionStorage.getItem(key) ?? "0");
  if (Date.now() - last > 10_000) {
    sessionStorage.setItem(key, String(Date.now()));
    window.location.reload();
  }
}

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    if (preloadErrors.has(error)) recoverPreloadError();
    reportClientError(
      "react.ErrorBoundary",
      error.message || "React render error",
      `${error.stack ?? ""}\n${info.componentStack ?? ""}`.trim()
    );
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-full w-full flex items-center justify-center p-6 bg-[var(--bg-canvas)] text-[var(--ink)]">
          <div className="max-w-md w-full p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] space-y-3">
            <h1 className="text-[15px] font-semibold">Something went wrong in the UI</h1>
            <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
              SpruceFable hit an unexpected render error. Your local projects, threads, and files are safe.
            </p>
            <pre className="p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border)] text-[11px] font-mono text-[var(--danger)] overflow-x-auto whitespace-pre-wrap">
              {this.state.error.message}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-8 px-3.5 rounded-md text-[12px] font-medium bg-[var(--action-bg)] text-[var(--action-fg)] hover:opacity-90 cursor-pointer"
            >
              Reload SpruceFable
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App startup={workspace} />
    </AppErrorBoundary>
  </React.StrictMode>
);
