export type OrbitQueue = {
  connected: boolean;
  paid: boolean;
  accounts: { handle: string; canPost: boolean }[];
  handle: string;
  total: number;
  posts: { id: string; text: string; due: number }[];
};

export function scheduleCommand(text: string) {
  const value = text.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ")
    .replace(/’/g, "'").replace(/^(?:can|could|would) you /i, "");
  if (
    /^(?:please )?(?:connect|open|link|show|check|set up|sign in to) (?:to )?orbit[ -]?x(?: mcp)?(?: for today| today)?$/i.test(
      value,
    )
  )
    return "orbit";
  // Explicit read-only questions. Keep writing and scheduling prompts out of this route.
  if (/^(?:please )?(?:what(?:'s| is)? (?:goes out|going out|scheduled|queued|posting)|(?:is there )?anything (?:scheduled|queued|going out)|what (?:posts|tweets) are (?:scheduled|queued)) (?:on |in |for )?(?:my )?orbit[ -]?x(?: (?:for )?today)?$/i.test(value))
    return "orbit";
  const request = value.replace(/^sho /i, "show ").replace(/\btoday's /i, "").replace(/ (?:for )?today\b/i, "");
  if (!/orbit/i.test(value) && !/today/i.test(value) && /\b(posts|tweets)$/i.test(value) && !/scheduled/i.test(value))
    return;
  if (/^(?:orbit[ -]?x )?(?:scheduled posts|schedule|timeline)(?: (?:on|in|for) orbit[ -]?x)?$/i.test(request) && /orbit/i.test(value))
    return "orbit";
  if (
    /^(?:what (?:do )?i have|what have i got|what have i|what posts (?:do )?i have) scheduled(?: (?:on|in|for) (?:orbit[ -]?x|x))?$/i.test(request) ||
    /^(?:(?:please )?(?:show|list|view|open|check)(?: me)?|what(?:'s| is| are)) (?:all )?(?:(?:my|the|on my) )?(?:orbit[ -]?x |x )?(?:scheduled(?: (?:posts|tweets))?|queue|timeline|schedule|posts|tweets)(?: (?:on|in|for) (?:orbit[ -]?x|x))?$/i.test(
      request,
    )
  )
    return /orbit/i.test(value) ? "orbit" : "queue";
}

export function scheduleDestination(text: string, lastQueue: string | null) {
  const command = scheduleCommand(text);
  if (!command) return;
  if (command === "queue" && (lastQueue !== "orbit" || /\b(?:on|in|for) x\b/i.test(text)))
    return "spruce";
  return /\b(connect|link|set up|sign in|all)\b/i.test(text) ||
    /\bopen orbit[ -]?x(?: mcp)?[.!?]*$/i.test(text.trim())
    ? "orbit" : "timeline";
}

export function orbitToday(posts: OrbitQueue["posts"], now = new Date()) {
  const day = now.toDateString();
  return posts.filter(post => new Date(post.due).toDateString() === day)
    .sort((a, b) => a.due - b.due);
}

export type OrbitVoice =
  | { status: "disconnected" }
  | { status: "choose"; handles: string[] }
  | { status: "unmatched" | "empty"; handle: string }
  | { status: "ready"; handle: string; fields: { label: string; text: string }[] };

export function voiceCommand(text: string) {
  const value = text.trim().toLowerCase().replace(/’/g, "'").replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ").replace(/^(?:please )?(?:(?:can|could|would) you )?(?:please )?/, "")
    .replace(/,? please$/, "").replace(/ (?:on|in|from|for) (?:orbit[ -]?)?x$/, "");
  if (/^(?:what does my (?:writing )?voice sound like|how do i sound|how would you describe my (?:writing )?voice)$/.test(value)) return true;
  return /^(?:(?:(?:show|tell|display|view|open|check|describe|pull up|let me see|can i see|i want to see|i'd like to see)(?: me)?|what(?:'s| is)) )?(?:my |the )?(?:(?:orbit[ -]?x|x|saved|brand|writing) )*(?:voice(?: profile| card| settings)?|writing style|tone of voice)$/.test(value);
}
