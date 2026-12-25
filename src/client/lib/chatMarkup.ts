export type ChatPart = string | Disclosure | Activity;
interface Activity {
  directive: string;
  title: string;
  detail?: string;
}

function activity(line: string): Activity | undefined {
  const match = /^ {0,3}::([a-z][\w-]*)\s*\{(.*)\}\s*$/i.exec(line);
  if (!match) return;
  const directive = match[1].toLowerCase();
  const fields = new Map<string, string>();
  for (const attr of match[2].matchAll(/(?:^|\s)([\w-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+))/g)) {
    fields.set(attr[1], (attr[2] ?? attr[3] ?? attr[4]).replace(/\\(["'\\])/g, "$1").trim());
  }
  const label = directive.replace(/[-_]+/g, " ");
  return {
    directive,
    title: fields.get("title") || fields.get("label") || fields.get("name") ||
      label[0].toUpperCase() + label.slice(1),
    detail: fields.get("body") || fields.get("message") || fields.get("description"),
  };
}

export function activityPreview(line: string, streaming = false) {
  if (!line.trimStart().startsWith("::")) return line;
  return activity(line)?.title ?? (streaming && pendingActivity.test(line) ? "" : line);
}

const pendingActivity = /^ {0,3}::(?:[a-z][\w-]*[ \t]*(?:\{.*)?)?$/i;

interface Disclosure {
  summary: string;
  open: boolean;
  parts: ChatPart[];
}

// Match code before tags. Fences may contain literal closing tags and incomplete HTML.
const tokens = /^( {0,3})(`{3,}|~{3,})([^\n]*)$|(`+)[^`\n]*?\4|<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][\w:.-]*)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>|^ {0,3}::[a-z][\w-]*[ \t]*\{.*\}[ \t]*\r?$/gim;
const inline: Record<string, string> = {
  b: "**", strong: "**", i: "*", em: "*", del: "~~", s: "~~", kbd: "`", code: "`",
};
const hidden = new Set(["script", "style", "iframe", "object", "template", "head", "svg"]);

// Only produce Markdown text, activity labels and native disclosure data.
// Never pass through element names, styles, event handlers or arbitrary attributes.
export function chatParts(source: string, streaming = false): ChatPart[] {
  if (!source.includes("<") && !source.includes("::")) return [source];
  const root: Disclosure = { summary: "", open: false, parts: [] };
  const stack = [root];
  let current = root;
  let summary = false;
  let fence = "";
  let skip = "";
  let offset = 0;
  let href = "";
  let pre = false;
  const closingNames = new Set(Array.from(source.matchAll(/<\/([a-z][\w:.-]*)\s*>/gi), m => m[1].toLowerCase()));
  const lists: number[] = [];
  const append = (value: string) => {
    if (!value || skip) return;
    if (summary) {
      current.summary += value;
      return;
    }
    const last = current.parts.length - 1;
    if (typeof current.parts[last] === "string") current.parts[last] += value;
    else current.parts.push(value);
  };
  for (const match of source.matchAll(tokens)) {
    const [raw, , marker, info, ticks, closing, tag] = match;
    if (fence) {
      if (marker?.startsWith(fence) && !info.trim()) fence = "";
      continue;
    }
    if (marker && !skip && !pre) {
      if (marker[0] !== "`" || !info.includes("`")) fence = marker;
      continue;
    }
    if (ticks) continue;
    const name = tag?.toLowerCase();
    append(source.slice(offset, match.index));
    offset = match.index! + raw.length;
    if (pre) {
      if (closing && name === "pre") {
        append("\n```\n");
        pre = false;
      } else if (name !== "code") append(raw);
      continue;
    }
    if (!name) {
      if (skip || raw.startsWith("<!--")) continue;
      const item = activity(raw);
      if (item && !summary) current.parts.push(item);
      else append(item?.title ?? raw);
      continue;
    }
    if (skip) {
      if (closing && name === skip) skip = "";
      continue;
    }
    if (hidden.has(name)) {
      if (!closing && !raw.endsWith("/>")) {
        if (streaming || closingNames.has(name)) skip = name;
        else if (/^<[a-z]+>$/i.test(raw)) append("`" + raw + "`");
      }
    } else if (name === "details") {
      summary = false;
      if (closing) {
        if (stack.length > 1) stack.pop();
        current = stack[stack.length - 1];
      } else if (stack.length < 16) {
        const child: Disclosure = { summary: "", open: /\sopen(?=[\s=>])/i.test(raw), parts: [] };
        current.parts.push(child);
        stack.push(child);
        current = child;
      }
    } else if (name === "summary") {
      summary = !closing && current !== root;
    } else if (name === "a") {
      if (closing) {
        if (href) append("](" + href + ")");
        href = "";
      } else {
        const target = /\shref\s*=\s*["']((?:https?:\/\/|mailto:)[^"'\s()<>]+)["']/i.exec(raw);
        href = target?.[1] ?? "";
        if (href) append("[");
      }
    } else if (Object.hasOwn(inline, name)) {
      append(inline[name]);
    } else if (name === "br") append("\n");
    else if (name === "hr") append("\n\n---\n\n");
    else if (/^h[1-6]$/.test(name)) append(closing ? "\n\n" : "\n\n" + "#".repeat(Number(name[1])) + " ");
    else if (/^(p|div|section|article|tr|blockquote)$/.test(name)) append("\n\n");
    else if (name === "ul" || name === "ol") {
      if (closing) lists.pop();
      else lists.push(name === "ol" ? 1 : 0);
      append("\n");
    } else if (name === "li" && !closing) {
      const index = lists.length - 1;
      append("\n" + (lists[index] ? lists[index]++ + ". " : "- "));
    } else if (name === "pre" && !closing) {
      pre = true;
      append("\n```\n");
    }
    else if (name === "td" || name === "th") append(closing ? " " : "");
    else if (/^<https?:\/\//i.test(raw)) append(raw.slice(1, -1));
    else if (!closing && !streaming && !closingNames.has(name) &&
      /^<[a-z][\w.-]*>$/i.test(raw) && !/^(img|input|link|meta|source|embed|wbr|area|base|col|param|track)$/.test(name)) {
      // Bare CLI placeholders and generic types are literal examples, not XML wrappers.
      append("`" + raw + "`");
    }
  }
  let tail = source.slice(offset);
  if (!fence && streaming) tail = tail.replace(/<\/?(?:[a-z][^<>]*)?$/i, "");
  if (!fence && !pre && streaming) {
    const start = tail.lastIndexOf("\n") + 1;
    if ((start || !offset) && pendingActivity.test(tail.slice(start))) tail = tail.slice(0, start);
  }
  append(tail);
  return root.parts;
}
