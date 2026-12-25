import { usageEvents, type UsageEvent } from "../../shared/usageEvents";

const key = "sprucefable_share_usage_v1";
export function sharesUsage() {
  try { return window.localStorage.getItem(key) === "true"; }
  catch { return false; }
}

export function setUsageSharing(enabled: boolean) {
  if (enabled) window.localStorage.setItem(key, "true");
  else window.localStorage.removeItem(key);
}

// Never include arbitrary properties, identifiers, or workspace content.
export function trackUsage(event: UsageEvent) {
  if (!sharesUsage() || !usageEvents.includes(event)) return;
  void fetch("https://usage.sprucefable.com/v1/event", {
    method: "POST", body: event, credentials: "omit", referrerPolicy: "no-referrer",
    redirect: "error", keepalive: true,
  }).catch(() => { /* Offline events are dropped. */ });
}
