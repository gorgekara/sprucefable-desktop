import type { OrbitQueue } from "@shared/orbitX";
import type { Post } from "@shared/spruce";
import { xReplyParts, type XSchedule } from "@shared/xSchedule";

// Only a standalone instruction in the X DM can authorize the displayed drafts.
export function scheduleIntent(input: string) {
  const command = input.trim().toLowerCase().replace(/[.!]+$/, "")
    .replace(/ +/g, " ").replace(/^please /, "").replace(/,? please$/, "")
    .replace(/ (?:on|in|via) orbit ?x$/, "").replace(/ at (?:the |their )?suggested times?$/, "");
  if (/^(?:schedule|queue) (?:it|this|that|(?:this |the )(?:post|tweet|draft))$/.test(command)) return "one";
  if (/^(?:schedule|queue) (?:all|them|these|those|all of (?:them|these|those)|(?:the )?(?:rest|others|remaining|other ones)|(?:all |these |those |the |the remaining |the other |remaining )(?:posts|tweets|drafts|ones)|(?:them|these|those) all)$/.test(command)) return "batch";
}

type Draft = { text: string; due: number };
type Queues = {
  spruce: () => Promise<XSchedule>;
  saveLocal?: (accountId: string, draft: Draft) => Promise<XSchedule>;
  list: (handle?: string) => Promise<OrbitQueue>;
  save: (handle: string, draft: Draft) => Promise<OrbitQueue>;
};

export function wantsOrbitSchedule(input: string): boolean {
  return /\b(?:on|in|via)\s+orbit\s?x\b/i.test(input);
}

export async function scheduleDrafts(
  intent: "one" | "batch",
  target: Post | undefined,
  username: string | undefined,
  queues: Queues,
  options?: { preferOrbit?: boolean },
) {
  if (!target || target.author !== "x-growth" || target.publishedUrl || target.files?.length)
    return "Ask for timed X drafts first. Nothing was scheduled.";
  const parts = xReplyParts(target.content).filter(part => typeof part !== "string");
  if (!parts.length || parts.some(part => "invalid" in part))
    return "Ask for complete X drafts with suggested times first.";
  if (intent === "one" && parts.length !== 1)
    return "Which draft? Choose Review and schedule on one, or type “schedule them all”.";
  if (intent === "batch" && parts.length === 1)
    return "I only see one draft in the latest reply. Type “schedule it” to queue that draft.";
  if (parts.some(part => !("due" in part) || part.due === undefined))
    return "Some drafts need a time. Use Review and schedule to set it. Nothing was scheduled.";

  const local = await queues.spruce();
  if (local.cloudError)
    return "Check your active X account and schedule before trying again.";

  // Default to local scheduling on this Mac when available and Orbit X wasn't explicitly requested.
  if (queues.saveLocal && !options?.preferOrbit && local.account) {
    const account = local.account;
    const seen = new Set(
      local.posts
        .filter((p) => !["failed", "missed"].includes(p.status))
        .map((p) => p.text.trim()),
    );
    const pending: Draft[] = [];
    let expired = 0;
    for (const part of parts) {
      if (!("text" in part) || part.due === undefined || seen.has(part.text.trim())) continue;
      if (part.due <= Date.now()) { expired++; continue; }
      seen.add(part.text.trim());
      pending.push({ text: part.text, due: part.due });
    }
    const skipped = parts.length - pending.length - expired;
    const times: string[] = [];
    for (const draft of pending) {
      try {
        const result = await queues.saveLocal(account.id, draft);
        if (!result.posts.some((p) => p.text === draft.text && p.due === draft.due))
          throw Error("Unconfirmed schedule");
        times.push(new Date(draft.due).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
      } catch {
        return `Confirmed ${times.length} of ${pending.length} new posts on this Mac for @${account.username}. I stopped at the first unconfirmed post. Check your local queue before retrying.`;
      }
    }
    return [
      times.length ? `Scheduled ${times.length} on this Mac for @${account.username} · ${times.join(", ")}.` : "No new posts scheduled.",
      skipped && `Skipped ${skipped} duplicate or previously submitted ${skipped === 1 ? "post" : "posts"}.`,
      expired && `Skipped ${expired} with past times.`,
    ].filter(Boolean).join(" ");
  }

  if (local.account && local.account.username.toLowerCase() !== username?.toLowerCase())
    return "Select the same account in Spruce and Orbit X before scheduling.";
  const queue = await queues.list(username);
  const { handle } = queue;
  if (!queue.connected || !queue.paid) return "Connect your X account in Spruce for local scheduling, or connect an active Orbit X plan.";
  if (!handle || (username && handle.toLowerCase() !== username.toLowerCase()) ||
      !queue.accounts.some(a => a.handle === handle && a.canPost))
    return "Open Orbit X and select the matching account before scheduling.";
  if (queue.total !== queue.posts.length) return "I couldn’t check the whole Orbit X queue for duplicates. Review the drafts individually.";

  const existing = [...queue.posts, ...local.posts.filter(p => !["failed", "missed"].includes(p.status))];
  const seen = new Set(existing.map(p => p.text.trim()));
  const pending: Draft[] = [];
  let expired = 0;
  for (const part of parts) {
    if (!("text" in part) || part.due === undefined || seen.has(part.text.trim())) continue;
    if (part.due <= Date.now()) { expired++; continue; }
    seen.add(part.text.trim());
    pending.push({ text: part.text, due: part.due });
  }
  const skipped = parts.length - pending.length - expired;
  const times: string[] = [];
  for (const draft of pending) {
    try {
      const result = await queues.save(handle, draft);
      if (result.handle !== handle || !result.posts.some(p => p.text === draft.text && p.due === draft.due))
        throw Error("Unconfirmed schedule");
      times.push(new Date(draft.due).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
    } catch {
      return `Confirmed ${times.length} of ${pending.length} new posts for @${handle}. I stopped at the first unconfirmed post. Check Orbit X before retrying.`;
    }
  }
  return [
    times.length ? `Scheduled ${times.length} on Orbit X for @${handle} · ${times.join(", ")}.` : "No new posts scheduled.",
    skipped && `Skipped ${skipped} duplicate or previously submitted ${skipped === 1 ? "post" : "posts"}.`,
    expired && `Skipped ${expired} with past times.`,
  ].filter(Boolean).join(" ");
}
