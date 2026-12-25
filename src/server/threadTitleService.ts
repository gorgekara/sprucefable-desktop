import { resolveThreadWorkspace } from "./gitSafety.js";
import type { MessageAttachment, Project, Thread } from "../shared/types.js";
import type { HarnessDb } from "./db.js";
import type { ProviderRegistry } from "./providers/registry.js";
import type { AgentProvider } from "./providers/types.js";
import type { WsHub } from "./wsHub.js";

const TITLE_TIMEOUT_MS = 18_000;
const MAX_TITLE_CHARS = 56;
const titleGenInFlight = new Set<string>();

const LEADING_FILLER_RE =
  /^(?:(?:hey|hi|hello|please|pls|can you|could you|would you|i want(?: you)?(?: to)?|i need(?: you)?(?: to)?|i'd like(?: you)?(?: to)?|help me(?: to)?|let's|lets)\s+)+/i;

const INVALID_TITLE_RE =
  /^(?:new thread|untitled|thread|chat|conversation|error|sorry|i cannot|i can't|as an ai)\b/i;

/**
 * Clean word-boundary fallback title used only when no AI provider is available
 * or headless AI title generation fails/times out.
 */
export function buildFallbackThreadTitle(
  prompt: string,
  attachments: MessageAttachment[] = []
): string {
  const raw = (prompt || "").trim();
  const stripped = raw
    .replace(/^@[a-z0-9_-]+\s+/gi, "")
    .replace(/^\/[a-z0-9_-]+\s*/i, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\u2014/g, ", ")
    .replace(/\s+/g, " ")
    .trim();

  const withoutFiller = stripped.replace(LEADING_FILLER_RE, "").trim();
  const basis = withoutFiller || stripped || attachments[0]?.name || "New thread";

  // Keep only the first sentence/clause if concise enough
  const firstClause = basis.split(/[\n\r.!?]+/)[0]?.trim() || basis;
  const candidate = firstClause.length >= 12 ? firstClause : basis;

  const trimmed = truncateAtWordBoundary(candidate, 48);
  if (!trimmed) return "New thread";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function truncateAtWordBoundary(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace >= Math.floor(maxLen * 0.55)) {
    return slice.slice(0, lastSpace).replace(/[,:;\-]+$/, "").trim();
  }
  return slice.replace(/[,:;\-]+$/, "").trim();
}

/**
 * Sanitizes raw LLM output into a single crisp thread title, or returns null
 * if the output looks invalid or empty.
 */
export function sanitizeAiThreadTitle(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;

  // Strip fenced code wrappers if the model accidentally added them
  let text = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```[a-z]*\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  // Take the first non-empty meaningful line
  const firstLine =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? "";

  if (!firstLine) return null;
  // Reject raw JSON objects/arrays
  if (
    (firstLine.startsWith("{") && firstLine.endsWith("}")) ||
    (firstLine.startsWith("[") && firstLine.endsWith("]"))
  ) {
    return null;
  }

  let clean = firstLine
    .replace(/^#+\s*/, "")
    .replace(/^[-*•]\s*/, "")
    .replace(/^(?:title|thread\s*title|subject)\s*:\s*/i, "")
    .replace(/^["'`“”‘’]+/, "")
    .replace(/["'`“”‘’]+$/, "")
    .replace(/\u2014/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/[.!?:;]+$/, "")
    .trim();

  if (clean.length < 2) return null;
  if (INVALID_TITLE_RE.test(clean)) return null;

  if (clean.length > MAX_TITLE_CHARS) {
    clean = truncateAtWordBoundary(clean, MAX_TITLE_CHARS);
  }

  return clean.length >= 2 ? clean : null;
}

function pickFastTitleModel(provider: AgentProvider): string | undefined {
  const cached = provider.getCachedStatus();
  const models = cached?.models ?? [];

  if (provider.id === "antigravity") {
    const fast = models.find((m) => /hydrogen|flash|lite|helium/i.test(`${m.value} ${m.name}`));
    return fast?.value ?? "gemini-4-hydrogen-low";
  }

  if (provider.id === "codex") {
    const fast = models.find((m) => /\b(mini|nano|spark|fast|flash)\b/i.test(`${m.value} ${m.name}`));
    return fast?.value ?? cached?.defaultModel ?? undefined;
  }

  return cached?.defaultModel ?? undefined;
}

function buildTitleGenerationPrompt(
  projectName: string,
  userPrompt: string,
  attachments: MessageAttachment[]
): string {
  const clippedPrompt = userPrompt.trim().slice(0, 1200);
  const attachmentNames = attachments
    .slice(0, 5)
    .map((a) => `${a.name} (${a.kind})`)
    .join(", ");

  const lines = [
    "Generate a short, descriptive title (3 to 6 words, max 48 characters) for a coding/product chat thread based ONLY on the user's opening request below.",
    "Rules:",
    "- Output ONLY the plain title on a single line.",
    "- No quotes, no markdown, no prefixes like Title:, no trailing period, and no em dashes.",
    "- Summarize the actual goal or feature instead of copying the raw first sentence (for example: Projects Overview Showcase Page, Fix Sidebar Hover Glitch, Stripe Checkout Webhook Setup).",
    "- Match the user's language if they wrote in a non-English language.",
    "- Do NOT use any tools, shell commands, or file reads.",
    "",
    `Project: ${projectName}`,
  ];

  if (clippedPrompt) {
    lines.push("User request:", clippedPrompt);
  }
  if (attachmentNames) {
    lines.push(`Attachments: ${attachmentNames}`);
  }

  return lines.join("\n");
}

export async function generateAiThreadTitle(params: {
  provider: AgentProvider;
  providers: ProviderRegistry;
  project: Project;
  prompt: string;
  attachments?: MessageAttachment[];
  cwd?: string;
  signal?: AbortSignal;
}): Promise<{ title: string; source: "ai" | "fallback" }> {
  const { provider, project, prompt, attachments = [], cwd, signal } = params;
  const fallback = buildFallbackThreadTitle(prompt, attachments);

  if (!prompt.trim() && attachments.length === 0) {
    return { title: fallback, source: "fallback" };
  }

  // Only the selected provider may see request data, even if another account is signed in.
  try {
    signal?.throwIfAborted();
    const status = provider.getCachedStatus() ?? await provider.getStatus();
    if (status?.authenticated && !signal?.aborted) {
      const res = await provider.runHeadlessPrompt({
        projectId: project.id,
        cwd: cwd || project.path,
        prompt: buildTitleGenerationPrompt(project.name, prompt, attachments),
        model: pickFastTitleModel(provider),
        effort: "low",
        timeoutMs: TITLE_TIMEOUT_MS,
        signal,
      });
      const cleaned = sanitizeAiThreadTitle(res.text);
      if (cleaned && !signal?.aborted) return { title: cleaned, source: "ai" };
    }
  } catch {
    // Keep the locally derived title when generation fails.
  }

  return { title: fallback, source: "fallback" };
}

/**
 * Generates a concise AI thread title in the background without blocking the active turn,
 * safely skipping the update if the user manually renamed or archived the thread in the meantime.
 */
export function scheduleAiThreadTitle(params: {
  db: HarnessDb;
  provider: AgentProvider;
  providers: ProviderRegistry;
  wsHub: WsHub;
  project: Project;
  thread: Thread;
  expectedTitle: string;
  signal?: AbortSignal;
  prompt: string;
  attachments?: MessageAttachment[];
}): void {
  const {
    db,
    provider,
    providers,
    wsHub,
    project,
    thread,
    expectedTitle,
    prompt,
    attachments = [],
  } = params;

  if (titleGenInFlight.has(thread.id)) return;
  titleGenInFlight.add(thread.id);

  void (async () => {
    try {
      const { title } = await generateAiThreadTitle({
        provider,
        providers,
        project,
        prompt,
        attachments,
        cwd: resolveThreadWorkspace(thread, project),
        signal: params.signal,
      });
      if (params.signal?.aborted) return;
      const latest = db.getThread(thread.id);
      if (!latest || latest.archivedAt || latest.providerId !== provider.id) return;
      // Respect manual user renames that happened while AI title generation was in flight
      if (latest.title !== expectedTitle) return;
      if (title === latest.title) return;

      const updated = db.updateThread(
        thread.id,
        { title },
        { touchUpdatedAt: false }
      );
      if (updated) {
        wsHub.broadcast({ type: "thread.updated", thread: updated });
      }
    } finally {
      titleGenInFlight.delete(thread.id);
    }
  })();
}
