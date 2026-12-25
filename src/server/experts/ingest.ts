import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import path from "node:path";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { extractText } from "unpdf";
import type { AgentProvider } from "../providers/types.js";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
});

turndown.remove(["script", "style", "noscript", "svg", "nav", "footer"]);

const MAX_FETCH_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 5;

const ALLOWED_TEXT_UPLOAD_EXTS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".html",
  ".htm",
  ".json",
  ".yaml",
  ".yml",
  ".xml",
  ".csv",
  ".tsv",
  ".rst",
  ".adoc",
  ".org",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".swift",
  ".kt",
  ".java",
  ".rb",
  ".php",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cs",
  ".sql",
  ".sh",
  ".zsh",
  ".bash",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".css",
  ".scss",
  ".less",
  ".graphql",
  ".gql",
  ".proto",
]);

export interface IngestedDocument {
  title: string;
  markdown: string;
  sourceUrl: string | null;
  fetchedAt: string;
  fileName: string;
  sourceType: "web" | "upload";
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs are allowed.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs containing embedded credentials are not allowed.");
  }

  // Strip IPv6 literal brackets so [::1] and [::ffff:127.0.0.1] are properly recognized by net.isIP
  const rawHost = parsed.hostname.toLowerCase();
  const host =
    rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;

  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    throw new Error("Refusing to fetch private or loopback addresses.");
  }

  // Reject decimal/octal/hex IPv4 obfuscation (e.g. 2130706433 or 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    throw new Error("Refusing to fetch numeric IP literals.");
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error("Refusing to fetch private or loopback IP addresses.");
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    // Fail closed if hostname cannot be resolved cleanly
    throw new Error(`Could not resolve hostname safely: ${host}`);
  }

  if (!records || records.length === 0) {
    throw new Error(`Hostname resolved to no addresses: ${host}`);
  }

  for (const r of records) {
    if (isPrivateIp(r.address)) {
      throw new Error("Refusing to fetch URLs resolving to private IP addresses.");
    }
  }

  return parsed;
}

export function isPrivateIp(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith("[") && ip.endsWith("]")) {
    ip = ip.slice(1, -1);
  }
  // Strip IPv6 zone identifier (e.g. fe80::1%en0)
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }

  if (net.isIPv4(ip)) {
    return isPrivateIpv4(ip);
  }

  if (net.isIPv6(ip)) {
    // Unspecified (::) and loopback (::1)
    if (ip === "::" || ip === "::1" || /^0{1,4}(?::0{1,4}){6}:0{0,3}[01]$/.test(ip)) {
      return true;
    }
    // IPv4-mapped IPv6 in dotted form (::ffff:127.0.0.1)
    const dottedMapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (dottedMapped && net.isIPv4(dottedMapped[1])) {
      return isPrivateIpv4(dottedMapped[1]);
    }
    // IPv4-mapped IPv6 in hex form (::ffff:7f00:1 or ::ffff:7f00:0001)
    const hexMapped = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMapped) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateIpv4(ipv4);
    }
    // Expand first hextet for prefix checks
    const firstPart = ip.split(":")[0] || "0";
    const firstVal = parseInt(firstPart, 16);
    if (Number.isNaN(firstVal)) return true;
    // Link-local fe80::/10 (0xfe80..0xfebf)
    if ((firstVal & 0xffc0) === 0xfe80) return true;
    // Unique local fc00::/7 (0xfc00..0xfdff)
    if ((firstVal & 0xfe00) === 0xfc00) return true;
    // Multicast ff00::/8
    if ((firstVal & 0xff00) === 0xff00) return true;
    // NAT64 well-known prefix 64:ff9b::/96 or documentation 2001:db8::/32
    if (ip.startsWith("64:ff9b:") || ip.startsWith("2001:db8:")) return true;
    // IPv4-compatible deprecated ::a.b.c.d
    const compat = ip.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
    if (compat && net.isIPv4(compat[1])) {
      return isPrivateIpv4(compat[1]);
    }
    return false;
  }

  // Unknown format: fail closed
  return true;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24 & TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255
  return false;
}

async function fetchWithValidatedRedirects(
  initialUrl: URL,
  signal: AbortSignal
): Promise<{ response: Response; finalUrl: URL }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const res = await fetch(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
      signal,
      headers: {
        "User-Agent": "SpruceFableLocalHarness/0.1 (+local-knowledge-pack)",
        Accept: "text/markdown, text/plain, text/html;q=0.9, */*;q=0.5",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      // Cancel body to release socket cleanly before following redirect
      await res.body?.cancel().catch(() => undefined);
      if (!location) {
        throw new Error(`HTTP ${res.status} redirect missing Location header.`);
      }
      if (hop === MAX_REDIRECT_HOPS) {
        throw new Error("Too many HTTP redirects.");
      }
      const nextRaw = new URL(location, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(nextRaw);
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error("Too many HTTP redirects.");
}

async function readResponseWithByteCap(res: Response, maxBytes: number): Promise<Buffer> {
  const declaredLen = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`Document exceeded ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`);
  }

  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error(`Document exceeded ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`);
    }
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Document exceeded ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export async function fetchUrlAsMarkdown(
  rawUrl: string,
  options?: { provider?: AgentProvider; cwd?: string; projectId?: string }
): Promise<IngestedDocument> {
  const initialUrl = await assertSafePublicUrl(rawUrl);
  const fetchedAt = new Date().toISOString();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);

  let htmlOrText = "";
  let contentType = "";
  let finalUrl = initialUrl;

  try {
    const { response: res, finalUrl: resolvedUrl } = await fetchWithValidatedRedirects(
      initialUrl,
      controller.signal
    );
    finalUrl = resolvedUrl;

    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${res.status} fetching ${finalUrl.toString()}`);
    }

    contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const buf = await readResponseWithByteCap(res, MAX_FETCH_BYTES);

    if (
      contentType.includes("application/pdf") ||
      finalUrl.pathname.toLowerCase().endsWith(".pdf")
    ) {
      const pdfDoc = await extractUploadedFileAsMarkdown(
        buf,
        path.basename(finalUrl.pathname) || "document.pdf"
      );
      return {
        ...pdfDoc,
        sourceUrl: finalUrl.toString(),
        fetchedAt,
        sourceType: "web",
      };
    }

    if (
      contentType &&
      !contentType.includes("text/") &&
      !contentType.includes("json") &&
      !contentType.includes("xml") &&
      !contentType.includes("xhtml") &&
      !contentType.includes("javascript")
    ) {
      throw new Error(`Unsupported content type for documentation reference: ${contentType}`);
    }

    htmlOrText = buf.toString("utf8");
  } finally {
    clearTimeout(timeout);
  }

  // Detect obvious interstitial bot/CAPTCHA challenge pages without falsely blocking documentation about CAPTCHAs or IAM
  const headSlice = htmlOrText.slice(0, 4000);
  const looksLikeChallengeInterstitial =
    htmlOrText.length < 18000 &&
    (/<title>\s*(?:just a moment\.\.\.|attention required!?|access denied|verify you are human)\s*<\/title>/i.test(
      headSlice
    ) ||
      /id=["'](?:cf-challenge-running|challenge-running|challenge-form)["']|cdn-cgi\/challenge-platform|cf-browser-verification/i.test(
        headSlice
      ) ||
      (/verify you are human/i.test(headSlice) && /ray id|cloudflare|captcha/i.test(headSlice)));
  if (looksLikeChallengeInterstitial) {
    throw new Error("Page is gated by an anti-bot or sign-in check; skipped.");
  }

  const isPlainMarkdown =
    contentType.includes("text/markdown") ||
    contentType.includes("text/plain") ||
    finalUrl.pathname.endsWith(".md") ||
    finalUrl.pathname.endsWith(".txt");

  if (isPlainMarkdown) {
    const title = extractMarkdownTitle(htmlOrText) ?? deriveTitleFromUrl(finalUrl);
    return {
      title,
      markdown: trimMaxLength(htmlOrText),
      sourceUrl: finalUrl.toString(),
      fetchedAt,
      fileName: deriveFileNameFromUrl(finalUrl),
      sourceType: "web",
    };
  }

  // HTML extraction via linkedom + Mozilla Readability + Turndown
  const { document } = parseHTML(htmlOrText);
  const reader = new Readability(document as unknown as Document);
  const article = reader.parse();

  let title = article?.title?.trim() || document.title?.trim() || deriveTitleFromUrl(finalUrl);
  let markdown = "";
  if (article?.content) {
    markdown = turndown.turndown(article.content).trim();
  } else {
    const main = document.querySelector("main") ?? document.querySelector("article") ?? document.body;
    markdown = main ? turndown.turndown(main.innerHTML).trim() : "";
  }

  // If HTML was a thin JS SPA shell, fall back cleanly to Antigravity's URL reader when available
  if (markdown.length < 250 && options?.provider && options.cwd) {
    try {
      const fallback = await options.provider.runHeadlessPrompt({
        projectId: options.projectId,
        cwd: options.cwd,
        model: "gemini-4-hydrogen-low",
        timeoutMs: 45000,
        prompt: `Read the documentation page at ${finalUrl.toString()} using your URL reading tool and return clean Markdown summarizing its key APIs, guidelines, patterns, and pitfalls. If the page is gated by login or CAPTCHA, respond only with BLOCKED.`,
      });
      if (
        fallback.text &&
        !/^\s*BLOCKED\b/i.test(fallback.text) &&
        fallback.text.trim().length > markdown.length
      ) {
        markdown = fallback.text.trim();
        title = extractMarkdownTitle(markdown) ?? title;
      }
    } catch {
      // Keep direct extraction result
    }
  }

  if (markdown.length < 80) {
    throw new Error("Page returned too little readable text (likely requires client rendering or auth).");
  }

  return {
    title,
    markdown: trimMaxLength(markdown),
    sourceUrl: finalUrl.toString(),
    fetchedAt,
    fileName: deriveFileNameFromUrl(finalUrl),
    sourceType: "web",
  };
}

export async function extractUploadedFileAsMarkdown(
  buffer: Buffer,
  originalName: string
): Promise<IngestedDocument> {
  const ext = path.extname(originalName).toLowerCase();
  const baseTitle = path.basename(originalName, ext).replace(/[-_]+/g, " ").trim() || "Document";
  const fetchedAt = new Date().toISOString();

  if (ext === ".pdf") {
    const header = buffer.subarray(0, 5).toString("latin1");
    if (!header.startsWith("%PDF-")) {
      throw new Error("File has a .pdf extension but is not a valid PDF document.");
    }
    const extracted = await extractText(new Uint8Array(buffer), { mergePages: true });
    const text = Array.isArray(extracted.text)
      ? extracted.text.join("\n\n")
      : String(extracted.text ?? "");
    const clean = text.replace(/\u0000/g, "").trim();
    if (!clean) {
      throw new Error("PDF contained no extractable text (it may be scanned images).");
    }
    return {
      title: baseTitle,
      markdown: trimMaxLength(clean),
      sourceUrl: null,
      fetchedAt,
      fileName: `${baseTitle}.md`,
      sourceType: "upload",
    };
  }

  if (ext && !ALLOWED_TEXT_UPLOAD_EXTS.has(ext)) {
    throw new Error(
      `Unsupported reference file type (${ext}). Upload PDF, Markdown, text, HTML, JSON, YAML, CSV, or source code files.`
    );
  }

  if (looksLikeBinaryBuffer(buffer)) {
    throw new Error(
      "File appears to be binary rather than readable text or PDF; skipped."
    );
  }

  const rawText = buffer.toString("utf8").replace(/\u0000/g, "").trim();
  if (!rawText) {
    throw new Error("Uploaded file is empty.");
  }

  if (ext === ".html" || ext === ".htm") {
    const { document } = parseHTML(rawText);
    const reader = new Readability(document as unknown as Document);
    const article = reader.parse();
    const md = article?.content ? turndown.turndown(article.content) : turndown.turndown(rawText);
    return {
      title: article?.title?.trim() || baseTitle,
      markdown: trimMaxLength(md),
      sourceUrl: null,
      fetchedAt,
      fileName: `${baseTitle}.md`,
      sourceType: "upload",
    };
  }

  const title = extractMarkdownTitle(rawText) ?? baseTitle;
  return {
    title,
    markdown: trimMaxLength(rawText),
    sourceUrl: null,
    fetchedAt,
    fileName: `${baseTitle}.md`,
    sourceType: "upload",
  };
}

function looksLikeBinaryBuffer(buf: Buffer): boolean {
  if (buf.byteLength === 0) return false;
  // Common binary magic headers: PNG, JPEG, GIF, ZIP/DOCX/JAR, ELF, Mach-O, WebP/RIFF, GZIP
  if (
    (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ||
    (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
    (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) ||
    (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) ||
    (buf[0] === 0x1f && buf[1] === 0x8b) ||
    (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46)
  ) {
    return true;
  }
  const sampleLen = Math.min(buf.byteLength, 4096);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i];
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) suspicious++;
  }
  return suspicious / sampleLen > 0.05;
}

function extractMarkdownTitle(md: string): string | null {
  const match = md.match(/^#\s+(.+)$/m);
  return match ? match[1].trim().slice(0, 120) : null;
}

function deriveTitleFromUrl(url: URL): string {
  const segments = url.pathname.split("/").filter(Boolean);
  const last = segments.pop() ?? url.hostname;
  return last.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ") || url.hostname;
}

function deriveFileNameFromUrl(url: URL): string {
  const host = url.hostname.replace(/^www\./, "");
  const cleanPath = url.pathname.replace(/\/+$/, "");
  const pathPart = cleanPath
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const hash = crypto
    .createHash("sha256")
    .update(`${url.hostname}${cleanPath}${url.search}`)
    .digest("hex")
    .slice(0, 6);
  return `${host}-${pathPart || "index"}-${hash}.md`;
}

function trimMaxLength(text: string, maxChars = 120000): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n[Truncated at 120,000 characters for local indexing.]`;
}
