import type { MessageAttachment } from "@shared/types";

export type ComposerDraft = {
  text: string;
  attachments: MessageAttachment[];
  expectedFiles?: string[];
};

export type OutboxEntry = ComposerDraft & { key: string; deliveryUnknown?: boolean };

const storageKey = "bldy_drafts_v1";

function basename(name: string) {
  return name.split(/[?#]/)[0].split(/[/\\]/).pop()?.trim().slice(0, 255) || "attachment";
}

export function missingAttachments(expectedFiles: string[], attachments: MessageAttachment[]) {
  const missing = [...expectedFiles];
  for (const attachment of attachments) {
    const index = missing.indexOf(basename(attachment.name));
    if (index >= 0) missing.splice(index, 1);
  }
  return missing;
}

export function loadPersistedDraftTexts(): Map<string, ComposerDraft> {
  const drafts = new Map<string, ComposerDraft>();
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? "{}");
    if (!saved || typeof saved !== "object") return drafts;
    for (const [key, text] of Object.entries(saved)) {
      if (typeof text !== "string") continue;
      const names: unknown = saved.attachmentNames?.[key];
      const expectedFiles = Array.isArray(names)
        ? names.filter((name): name is string => typeof name === "string").map(basename)
        : [];
      if (text.trim() || expectedFiles.length) drafts.set(key, { text, attachments: [], expectedFiles });
    }
  } catch {
    /* Storage can be disabled or malformed. */
  }
  return drafts;
}

function reminders(draft: ComposerDraft) {
  return [
    ...draft.attachments.map((a) => basename(a.name)),
    ...missingAttachments(draft.expectedFiles ?? [], draft.attachments).map(basename),
  ];
}

export function loadOutbox(): OutboxEntry[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? "{}")?.outbox;
    if (!Array.isArray(saved)) return [];
    return saved.flatMap((row) => {
      if (typeof row?.key !== "string" || !row.key.includes(":") || typeof row.text !== "string") return [];
      const expectedFiles = Array.isArray(row.files)
        ? row.files.filter((name: unknown) => typeof name === "string").map(basename)
        : [];
      return row.text.trim() || expectedFiles.length
        ? [
            {
              key: row.key,
              text: row.text,
              attachments: [],
              expectedFiles,
              deliveryUnknown: row.deliveryUnknown === true,
            },
          ]
        : [];
    });
  } catch {
    return [];
  }
}

export function persistDraftTexts(
  drafts: Map<string, ComposerDraft>,
  currentKey: string,
  currentText: string,
  outbox: OutboxEntry[] = loadOutbox(),
) {
  try {
    // Keep text readable by older clients. Only basenames survive a reload.
    // Never reconstruct a live attachment from a path, URL or identifier in localStorage.
    const entries = new Map(drafts);
    const current = entries.get(currentKey);
    entries.delete(currentKey);
    if (currentKey !== "__none__" && (current || currentText.trim())) {
      entries.set(currentKey, { attachments: [], ...current, text: currentText });
    }
    entries.delete("__none__");
    const recent = [...entries].filter(
      ([, d]) => d.text.trim() || d.attachments.length || d.expectedFiles?.length,
    );
    const texts: Record<string, string> = {};
    const attachmentNames: Record<string, string[]> = {};
    for (const [key, draft] of recent) {
      texts[key] = draft.text;
      const names = reminders(draft);
      if (names.length) attachmentNames[key] = names;
    }
    // One atomic write keeps both sides of a swap consistent, including on pagehide.
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({
        ...texts,
        attachmentNames,
        outbox: outbox.map((d) => ({
          key: d.key,
          text: d.text,
          files: reminders(d),
          deliveryUnknown: d.deliveryUnknown,
        })),
      }),
    );
    return true;
  } catch {
    return false;
  }
}
