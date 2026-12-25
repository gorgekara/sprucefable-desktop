import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { ToggleSwitch } from "./ToggleSwitch";

export function DeveloperMode() {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ available: boolean; enabled: boolean }>("/api/developer-mode", { signal: controller.signal })
      .then(status => { if (status.available) setEnabled(status.enabled); })
      .catch(() => { /* Older servers and packaged installations lack live updates. */ });
    return () => controller.abort();
  }, []);

  if (enabled === undefined) return null;
  async function change(next: boolean) {
    setBusy(true);
    setError("");
    try {
      await apiRequest("/api/developer-mode", {
        method: "POST", headers: { "X-Spruce-Mode": "toggle" },
        body: JSON.stringify({ enabled: next }),
      });
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch Developer Mode.");
      setBusy(false);
    }
  }
  return (
    <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border)] flex items-center justify-between gap-3">
      <div>
        <div className="text-[13px] font-semibold text-[var(--ink)]">Developer Mode</div>
        <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5" role="status">
          {busy ? "Switching interface…" : "Apply interface edits as you save. Switching reloads the window once. Save pending edits and send attachments first. Running tasks continue. Turns off when the server restarts."}
        </div>
        {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
      </div>
      <ToggleSwitch ariaLabel="Developer Mode" disabled={busy} checked={enabled} onChange={change} />
    </div>
  );
}
