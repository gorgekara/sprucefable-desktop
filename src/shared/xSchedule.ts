export type XAccount = { cloud?: boolean; id: string; username: string };
export type XLocalProfile = {
  voice: string;
  project: string;
  bio: string;
  topics: string;
  knowledge: string;
};
export const EMPTY_X_LOCAL_PROFILE: XLocalProfile = {
  voice: "",
  project: "",
  bio: "",
  topics: "",
  knowledge: "",
};
export type XPost = {
  cloud?: boolean;
  id: string;
  account: string;
  username: string;
  text: string;
  due: number;
  status:
    | "scheduled"
    | "publishing"
    | "published"
    | "failed"
    | "uncertain"
    | "missed";
  remote: string | null;
  error: string | null;
};
export type XSchedule = {
  cloudError?: string;
  callback: string;
  clientId: string | null;
  accounts: XAccount[];
  account: XAccount | null;
  posts: XPost[];
  profile?: XLocalProfile;
};
export type XReplyPart = string | { text: string; due?: number } | { invalid: true };

export function xReplyParts(content: string): XReplyPart[] {
  const parts: XReplyPart[] = [];
  let cursor = 0;
  for (const match of content.matchAll(/```x-post\b\s*([\s\S]*?)(?:```|$)/g)) {
    const before = content.slice(cursor, match.index);
    if (before.trim()) parts.push(before);
    cursor = match.index + match[0].length;
    try {
      const obj = match[0].endsWith("```") ? JSON.parse(match[1]) : null;
      if (typeof obj?.text === "string" && obj.text.trim()) {
        const due = typeof obj.at === "string" ? Date.parse(obj.at) : NaN;
        parts.push({ text: obj.text, due: Number.isFinite(due) ? due : undefined });
        continue;
      }
    } catch { /* Incomplete drafts must never expose JSON or enable posting. */ }
    parts.push({ invalid: true });
  }
  if (content.slice(cursor).trim()) parts.push(content.slice(cursor));
  return parts;
}

// A message ID alone can only identify a single draft.
export function xProposal(content: string) {
  const parts = xReplyParts(content);
  const drafts = parts.filter(part => typeof part !== "string");
  if (drafts.length !== 1 || !("text" in drafts[0])) return null;
  return { ...drafts[0], description: parts.filter(part => typeof part === "string").join("").trim() };
}

export function isPostNow(text: string) {
  return /^(?:please\s+)?(?:post|publish|tweet)(?:\s+(?:it|this|that|the draft)(?:\s+on x)?(?:\s+now)?|\s+now)(?:,?\s+please)?[.!]*$/i.test(
    text.trim(),
  );
}
