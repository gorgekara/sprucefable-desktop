import type { Message } from "./types.js";

export type TranscriptHit = { id: string; excerpt: string };
export type TranscriptWindow = {
  messages: Message[];
  total: number;
  index: number;
  target: string | null;
  hits: (TranscriptHit & { index: number })[];
};

// Keep local and server matches identical, including literal punctuation and Unicode.
export function transcriptHit(
  message: Pick<Message, "id" | "content" | "thoughts" | "toolCalls" | "consultations">,
  needle: string,
): TranscriptHit | null {
  const sources = [
    message.content,
    message.thoughts,
    ...message.toolCalls.flatMap((call) => [call.title, call.outputText, call.diffText]),
    ...message.consultations.flatMap((c) => [c.name, c.brief]),
  ];
  for (const text of sources) {
    if (!text) continue;
    const start = text.toLowerCase().indexOf(needle);
    if (start < 0) continue;
    const left = Math.max(0, start - 36);
    return {
      id: message.id,
      excerpt: (left ? "…" : "") + text.slice(left, left + 110).replace(/\s+/g, " "),
    };
  }
  return null;
}

export function selectHits(hits: TranscriptHit[], requested: number) {
  const total = hits.length;
  const index = Math.max(0, Math.min(requested, total - 1));
  const start = Math.max(0, Math.min(index - 2, total - 5));
  return {
    total,
    index,
    target: hits[index]?.id ?? null,
    hits: hits.slice(start, start + 5).map((hit, offset) => ({ ...hit, index: start + offset })),
  };
}
