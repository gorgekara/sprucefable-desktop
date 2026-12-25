import { RAW_EMOJIS } from "@shared/emojis";
export interface EmojiEntry {
  emoji: string;
  shortcode: string;
  aliases: string[];
  keywords: string[];
}

export interface EmojiMatch {
  emoji: string;
  shortcode: string;
  displayCode: string;
  label: string;
}

export const EMOJI_CATALOG: EmojiEntry[] = RAW_EMOJIS.map(
  ([emoji, shortcode, aliases, keywords = []]) => ({
    emoji,
    shortcode,
    aliases,
    keywords,
  })
);

// Shortcodes and aliases that collide with common developer prose/syntax (e.g. `:x:`, `:key:`, `:file:`).
// They remain searchable via the `:shortcode` autocomplete menu, but will not silently auto-replace typed text.
const AUTO_REPLACE_SKIP_CODES = new Set([
  "ok",
  "x",
  "v",
  "error",
  "key",
  "file",
  "test",
  "git",
  "ai",
  "url",
  "dir",
  "doc",
  "tag",
  "web",
  "mac",
  "ui",
  "rm",
  "oh",
  "hi",
  "yes",
  "no",
  "qa",
  "id",
]);

const EXACT_SHORTCODE_MAP = new Map<string, string>();
const AUTO_REPLACE_MAP = new Map<string, string>();
for (const entry of EMOJI_CATALOG) {
  const primary = entry.shortcode.toLowerCase();
  EXACT_SHORTCODE_MAP.set(primary, entry.emoji);
  if (!AUTO_REPLACE_SKIP_CODES.has(primary)) {
    AUTO_REPLACE_MAP.set(primary, entry.emoji);
  }
  for (const alias of entry.aliases) {
    const key = alias.toLowerCase();
    if (!EXACT_SHORTCODE_MAP.has(key)) {
      EXACT_SHORTCODE_MAP.set(key, entry.emoji);
    }
    if (!AUTO_REPLACE_SKIP_CODES.has(key) && !AUTO_REPLACE_MAP.has(key)) {
      AUTO_REPLACE_MAP.set(key, entry.emoji);
    }
  }
}

function isInsideBackticks(textBeforeCursor: string): boolean {
  // Check unclosed triple-backtick or triple-tilde code fences first
  const backtickFences = textBeforeCursor.match(/```/g);
  if (backtickFences && backtickFences.length % 2 === 1) return true;
  const tildeFences = textBeforeCursor.match(/~~~/g);
  if (tildeFences && tildeFences.length % 2 === 1) return true;
  // Remove closed fenced blocks, then scan inline backtick spans (single or double backticks)
  const withoutFences = textBeforeCursor
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "");
  const lastNewline = withoutFences.lastIndexOf("\n");
  const currentLine = lastNewline === -1 ? withoutFences : withoutFences.slice(lastNewline + 1);
  let openTickLen = 0;
  let i = 0;
  while (i < currentLine.length) {
    if (currentLine[i] === "`") {
      let run = 0;
      while (i + run < currentLine.length && currentLine[i + run] === "`") run++;
      if (openTickLen === 0) {
        openTickLen = run;
      } else if (run === openTickLen) {
        openTickLen = 0;
      }
      i += run;
    } else {
      i += 1;
    }
  }
  return openTickLen > 0;
}

/**
 * Detects an active `:shortcode` token right before the cursor for autocomplete.
 * Requires at least 2 characters after `:`, start-of-string/whitespace/opening-punctuation/emoji before `:`,
 * and ignores text inside Markdown code backticks or tilde fences.
 */
export function matchEmojiAutocomplete(beforeCursor: string): {
  query: string;
  startIndex: number;
} | null {
  if (isInsideBackticks(beforeCursor)) return null;
  const match = beforeCursor.match(
    /(^|[\s([{"']|\p{Extended_Pictographic}\uFE0F?):([a-z0-9_+-]{2,24})$/iu
  );
  if (!match) return null;
  const prefixLen = match[1].length;
  const startIndex = (match.index ?? 0) + prefixLen;
  return {
    query: match[2].toLowerCase(),
    startIndex,
  };
}

/**
 * Immediately converts a completed `:shortcode:` right before the cursor (e.g. `:lol:` -> `😂`).
 * Returns null if the shortcode is unknown, dev-clashing, or inside code backticks.
 */
export function tryAutoReplaceCompletedShortcode(
  value: string,
  cursor: number
): { nextValue: string; nextCursor: number } | null {
  const before = value.slice(0, cursor);
  if (isInsideBackticks(before)) return null;
  const match = before.match(
    /(^|[\s([{"']|\p{Extended_Pictographic}\uFE0F?):([a-z0-9_+-]{2,24}):$/iu
  );
  if (!match) return null;
  const code = match[2].toLowerCase();
  const emoji = AUTO_REPLACE_MAP.get(code);
  if (!emoji) return null;

  const prefixLen = match[1].length;
  const tokenStart = (match.index ?? 0) + prefixLen;
  const nextBefore = before.slice(0, tokenStart) + emoji;
  const after = value.slice(cursor);
  return {
    nextValue: nextBefore + after,
    nextCursor: nextBefore.length,
  };
}

/**
 * Replaces exact `:shortcode:` sequences outside Markdown fenced/inline code blocks
 * (useful when pasting or submitting text containing `:lol:` or `:rocket:`).
 */
export function replaceEmojiShortcodesInText(text: string): string {
  if (!text.includes(":")) return text;
  // Preserve fenced code blocks (``` or ~~~) and inline code spans (single or double backticks) verbatim
  const segments = text.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|``[^`\n]+``|`[^`\n]+`)/g);
  const pattern = /(^|[\s([{"']|\p{Extended_Pictographic}\uFE0F?):([a-z0-9_+-]{2,24}):/giu;
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      let current = seg;
      // Run up to 6 passes so adjacent shortcodes like `:lol::fire:` all convert cleanly
      for (let pass = 0; pass < 6; pass++) {
        let changed = false;
        const next = current.replace(pattern, (full, lead: string, rawCode: string) => {
          const emoji = AUTO_REPLACE_MAP.get(rawCode.toLowerCase());
          if (!emoji) return full;
          changed = true;
          return `${lead}${emoji}`;
        });
        current = next;
        if (!changed) break;
      }
      return current;
    })
    .join("");
}

/**
 * Searches the emoji catalog and ranks exact shortcode/alias matches first,
 * followed by prefix matches, then substring/keyword matches.
 */
export function searchEmojiShortcodes(rawQuery: string, limit = 8): EmojiMatch[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];

  const scored: Array<{ rank: number; match: EmojiMatch }> = [];

  for (const entry of EMOJI_CATALOG) {
    let rank = 99;
    let displayCode = entry.shortcode;

    if (entry.shortcode === q) {
      rank = 0;
      displayCode = entry.shortcode;
    } else {
      const exactAlias = entry.aliases.find((a) => a === q);
      if (exactAlias) {
        rank = 1;
        displayCode = exactAlias;
      } else if (entry.shortcode.startsWith(q)) {
        rank = 2;
        displayCode = entry.shortcode;
      } else {
        const prefixAlias = entry.aliases.find((a) => a.startsWith(q));
        if (prefixAlias) {
          rank = 3;
          displayCode = prefixAlias;
        } else if (entry.shortcode.includes(q)) {
          rank = 4;
          displayCode = entry.shortcode;
        } else {
          const subAlias = entry.aliases.find((a) => a.includes(q));
          if (subAlias) {
            rank = 5;
            displayCode = subAlias;
          } else if (entry.keywords.some((k) => k.startsWith(q) || k.includes(q))) {
            rank = 6;
            displayCode = entry.shortcode;
          }
        }
      }
    }

    if (rank < 99) {
      scored.push({
        rank,
        match: {
          emoji: entry.emoji,
          shortcode: entry.shortcode,
          displayCode,
          label: entry.aliases.length > 0 && displayCode !== entry.shortcode
            ? `:${displayCode}: (${entry.shortcode})`
            : `:${displayCode}:`,
        },
      });
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.match.displayCode.length - b.match.displayCode.length);
  return scored.slice(0, limit).map((s) => s.match);
}
