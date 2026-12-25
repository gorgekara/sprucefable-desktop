// Only expand commands already available in the current project and thread.
const aliases: Record<string, string[]> = {
  "new-project": ["import folder", "import project", "open directory", "add repository", "connect repo"],
  "new-thread": ["ask a question", "ask ai", "start a chat", "new conversation"],
  "new-worktree-thread": ["try changes separately", "isolated branch", "sandbox", "parallel work"],
  "quick-rewind": [
    "undo changes",
    "roll back",
    "rollback",
    "revert changes",
    "restore files",
    "undo edits",
  ],
  "show-cost": ["how much did this cost", "spending", "token cost", "chat cost", "how much did i spend"],
  "export-thread": [
    "share chat",
    "download chat",
    "save chat",
    "export conversation",
    "share conversation",
  ],
  experts: [
    "experts",
    "add expert",
    "edit team",
    "manage team",
    "invite specialist",
    "add agent",
    "team settings",
  ],
  forum: ["ask the team", "team discussion", "ask experts", "discuss with team", "roundtable"],
  handoff: [
    "where did i leave off",
    "where were we",
    "project summary",
    "resume last session",
    "last session",
    "continue work",
    "catch up",
    "next steps",
  ],
  "new-schedule": [
    "run every morning",
    "recurring task",
    "repeat task",
    "schedule task",
    "daily reminder",
    "new automation",
  ],
  archive: [
    "get chat back",
    "restore chat",
    "recover thread",
    "deleted chat",
    "unarchive",
    "restore project",
  ],
};

export function commandPhrase(value: string) {
  return value
    .toLowerCase()
    .replace(/[?!.,]+$/g, "")
    .trim()
    .replace(/^(?:(?:can|could|would) you |please |how (?:do|can) i )+/, "")
    .replace(/\b(?:a|the|my|this)\s+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const phrases = new Map(
  Object.entries(aliases).map(([key, values]) => ["action-" + key, values.map(commandPhrase)] as const),
);

export function aliasMatch(id: string, phrase: string) {
  return phrase !== "" && phrases.get(id)?.includes(phrase);
}

// Suggest a correction without selecting or executing a guessed command.
export function suggestCommand(query: string, labels: string[]) {
  const q = query.trim().toLowerCase();
  if (!/^[a-z]{4,24}$/.test(q)) return;
  const words: string[] =
    labels
      .join(" ")
      .toLowerCase()
      .match(/[a-z]{4,}/g) ?? [];
  if (words.includes(q)) return;
  const close = words.find((word) => {
    if (Math.abs(word.length - q.length) > 1) return false;
    let i = 0;
    while (i < q.length && word[i] === q[i]) i++;
    if (word.length !== q.length)
      return word.slice(i + Number(word.length > q.length)) === q.slice(i + Number(q.length > word.length));
    return (
      word.slice(i + 1) === q.slice(i + 1) ||
      (word[i] === q[i + 1] && word[i + 1] === q[i] && word.slice(i + 2) === q.slice(i + 2))
    );
  });
  if (close || q.length < 7) return close;
  // Longer words can have one key typed early or late. Allow a short shift
  // only when the surrounding letters match and there is a single candidate.
  const shifted = new Set(words.filter(word => {
    if (word.length !== q.length) return false;
    let i = 0;
    while (word[i] === q[i] && i < q.length) i++;
    let j = q.length - 1;
    while (j > i && word[j] === q[j]) j--;
    if (j - i < 2 || j - i > 3) return false;
    const a = q.slice(i, j + 1);
    const b = word.slice(i, j + 1);
    return a.slice(1) + a[0] === b || b.slice(1) + b[0] === a;
  }));
  if (shifted.size === 1) return [...shifted][0];
}

// Whole requests take precedence over individual nouns. In particular,
// "discussion" is also a forum keyword and "spend" can refer to time.
const goals: [string, RegExp][] = [
  [
    "export-thread",
    /\b(?:turn|convert|put|make)\b.*\b(?:discussion|chat|thread|conversation|transcript) (?:in(?:to)?|as|to) (?:(?:plain )?text|markdown|txt|md)\b/,
  ],
  ["handoff", /\b(?:bring|get) (?:me|us) up to speed\b/],
  ["archive", /\b(?:hid|stashed|put away|unhide) (?:our |that )?(?:chats?|threads?|conversations?|discussions?)\b/],
  ["switch-model", /\b(?:spend|take) (?:a little |some )?(?:longer|more time) (?:to )?(?:think|reason)(?:ing)?\b/],
  [
    "find-in-thread",
    /^(?:search|find|look up) (?:(?:in|within|through) )?(?:(?:current|our) )?(?:discussion|chat|thread|conversation)(?:$| for\b)/,
  ],
  [
    "compact-thread",
    /\bfit (?:more|longer|larger|bigger) (?:messages?|chats?|threads?|conversations?|tokens?) (?:in|into|inside) (?:(?:chat|context|current) )?window\b/,
  ],
  ["theme", /^(?:make|set|turn|change|switch) (?:app |window |chat )?background (?:to )?(?:white|black|light|dark)$/],
];

// Only expand goals for actions. Workspace text stays literal.
const intents: [string, RegExp][] = [
  // Short ambiguous requests need stronger boundaries than explicit nouns.
  ["quick-rewind", /^(?:go|take me|step) back(?: one (?:step|change|edit))?$|\bput .+ back (?:to )?(?:the )?(?:way|how) (?:it|they) (?:was|were)\b/],
  ["handoff", /\bpick up (?:work|where|from|our work)\b|\b(?:last|previous|prior) (?:shift|session)(?:'s)? (?:notes|summary|log)\b/],
  ["new-worktree-thread", /\bkeep (?:current )?(?:checkout|branch|working tree|workspace) (?:clean|unchanged|untouched)\b/],
  ["archive", /\b(?:chats?|threads?|conversations?)\b.*\b(?:put away|hid|stashed)\b/],
  ["compact-thread", /\b(?:make|free|clear) (?:up )?(?:more )?(?:room|space)\b.*\b(?:messages?|chat|context|tokens?|conversation)\b/],
  ["new-thread", /\b(?:blank|clean|fresh) slate\b/],
  ["new-project", /^project$/],
  ["new-schedule", /^automation$/],
  [
    "analytics",
    /\b(?:analytics|statistics|stats|across projects|all threads|monthly spending|usage dashboard)\b/,
  ],
  [
    "compact-thread",
    /\b(?:reduce|trim|free|shrink|compress|shorten)\b.*\b(?:tokens?|context|space|window|thread|chat)\b/,
  ],
  [
    "show-cost",
    /\b(?:spend(?:ing)?|spent|costs?|money|bill(?:ing)?|price|charges?|tokens?|usage|budget|expensive|credits?)\b/,
  ],
  [
    "export-thread",
    /\b(?:export|download|share|save|send|email|copy|keep|print)\b.*\b(?:transcript|thread|conversation|chat|discussion|markdown|dialogue|colleague)\b|\b(?:transcript|markdown)\b/,
  ],
  [
    "quick-rewind",
    /\b(?:undo|rewind|rollback|revert|checkpoints?|roll back|discard (?:edits|changes|what)|safe point|before (?:your|that|last) (?:edit|change))\b/,
  ],
  [
    "archive",
    /\b(?:unarchive|archived?|trash|history|(?:old|lost|missing|hidden|closed|deleted|past|removed|previous) (?:chats?|threads?|conversations?|discussions?))\b/,
  ],
  [
    "new-worktree-thread",
    /\b(?:worktrees?|isolat(?:e|ed|ion)|sandbox|parallel|separate (?:branch|checkout|copy)|safe copy|(?:git|new|another) branch|(?:without|avoid) (?:touching|affecting|changing|modifying) (?:main|master|working|current))\b/,
  ],
  [
    "new-schedule",
    /\bon (?:weekdays|weekends|(?:mon|tues|wednes|thurs|fri|satur|sun)days) at (?:\d{1,2}(?:am|pm)?|noon|midnight)\b/,
  ],
  [
    "new-schedule",
    /\b(?:schedul(?:e|ed|ing)|recurring|remind(?:er| me)|daily|weekly|nightly|monthly|repeat(?:ed|ing)?|every (?:\w+)|each (?:morning|day|week|weekday|night))\b/,
  ],
  [
    "shortcuts",
    /\b(?:shortcut[s]?|hotkeys?|key\s?bindings?|keyboard|key (?:combos?|combinations?|commands?)|without (?:a )?mouse|cheat ?sheet)\b/,
  ],
  [
    "theme",
    /\b(?:themes?|appearance|dark(?:er)?|(?:bright(?:er)?|light(?:er)?) (?:background|mode|theme)|night mode|contrast|less bright|color scheme|dim (?:my |the )?screen)\b/,
  ],
  ["terminal", /\b(?:terminal|shell|console|command line|bash|zsh|cli|type git|run git|command prompt)\b/],
  [
    "switch-model",
    /\b(?:models?|reasoning|thinking|effort|think (?:harder|longer|more)|reason more|how long (?:you|to|it) think|(?:change|switch|faster|smarter) ai)\b/,
  ],
  [
    "settings",
    /\b(?:settings?|providers?|preferences|config(?:uration)?|login|log in|sign in|connect (?:an )?account|api key|authentication)\b/,
  ],
  [
    "handoff",
    /\b(?:handoff|handover|resume|catch (?:me )?up|left off|i stop(?:ped)?|last time|session summary|(?:doing|working on) yesterday|continue (?:previous|yesterday|where))\b/,
  ],
  [
    "project-rules",
    /\b(?:rules?|memory|agents\.md|instructions?|guidelines?|conventions?|remember|coding standards?)\b/,
  ],
  [
    "new-thread",
    /\b(?:start|open|begin|create)\b.*\b(?:new|another|fresh|blank)\b.*\b(?:discussion|conversation|thread|chat)\b/,
  ],
  [
    "forum",
    /\b(?:forums?|brainstorm(?:ing)?|discuss(?:ion)?|debate|opinions?|round ?table|group advice|team chat|consensus|second opinions?)\b/,
  ],
  ["experts", /\b(?:experts?|specialists?|agents?|personas?|squad|reviewers?|add someone|team of)\b/],
  [
    "inspector",
    /\b(?:inspect(?:or)?|sidebar|(?:right |side )panel|panel on (?:the )?right|diffs?|changes|changed|modified|details|(?:which|what) files)\b/,
  ],
  [
    "compact-thread",
    /\b(?:compact|compress|summari[sz]e|context|shorten|shrink|free (?:up )?space|reduce size|condense)\b/,
  ],
  ["find-in-thread", /\b(?:find|search|ctrl f|cmd f|look up|where (?:was|did)|mentioned|wrote earlier)\b/],
  [
    "new-project",
    /\b(?:folders?|codebases?|director(?:y|ies)|repositor(?:y|ies)|repo|workspace|(?:open|connect|add|existing|import) (?:an )?(?:app|project|code)|bring in code)\b/,
  ],
  [
    "new-thread",
    /\b(?:new|another|blank|fresh|start|create)\b.*\b(?:question|chat|thread|conversation|over|discussion|topic)\b|\b(?:different|change) topic|something else\b/,
  ],
];

function intentPhrase(query: string) {
  if (query.length > 160) return "";
  const phrase = commandPhrase(query).replace(/[-_]/g, " ").replace(/’/g, "'");
  return /\b(?:never|don'?t|do not|cancel)\b/.test(phrase) ? "" : phrase;
}

export function commandIntent(query: string, correction?: string) {
  const original = intentPhrase(query);
  if (!original) return;
  const corrected = correction && intentPhrase(correction);
  // Corrected requests can disambiguate a broad keyword, but never
  // override a specific request or revive a negated one.
  for (const rules of [goals, intents]) {
    const hit = rules.find(([, pattern]) => pattern.test(original))
      ?? (corrected && rules.find(([, pattern]) => pattern.test(corrected)));
    if (hit) return "action-" + hit[0];
  }
}

// One edit per word, only against vocabulary of actions available in this context.
export function correctCommand(query: string, vocabulary: string[]) {
  const text = query.toLowerCase().trim();
  if (!/^[a-z ]{4,60}$/.test(text)) return;
  const words: string[] =
    vocabulary
      .join(" ")
      .toLowerCase()
      .match(/[a-z]{4,}/g) ?? [];
  // A plural of a known word is already valid. Don't spend the correction
  // on "messages" when the typo is in the verb before it.
  const vocabularySet = new Set(words);
  const plural = (word: string) => word.endsWith("s") && vocabularySet.has(word.slice(0, -1));
  const tokens = text.split(/\s+/);
  let edits = 0;
  const fixed = tokens.map((word) => {
    if (vocabularySet.has(word) || plural(word)) return word;
    const stem = word.endsWith("s") ? suggestCommand(word.slice(0, -1), words) : undefined;
    const suggestion = suggestCommand(word, words) ?? (stem && !stem.endsWith("s") ? stem + "s" : undefined);
    if (suggestion) edits++;
    return suggestion ?? word;
  });
  return edits === 1 ? fixed.join(" ") : undefined;
}
