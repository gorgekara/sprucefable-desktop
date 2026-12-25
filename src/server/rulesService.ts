import fs from "node:fs";
import path from "node:path";
import type {
  CustomSlashCommand,
  Project,
  ProjectRulesDocument,
} from "../shared/types.js";
import { getAppDataDir } from "./db.js";
import type { AgentProvider } from "./providers/types.js";

const PROJECT_RULE_CANDIDATES = ["AGENTS.md", "CLAUDE.md", ".bldy/RULES.md"] as const;
type AllowedRuleFileName = (typeof PROJECT_RULE_CANDIDATES)[number];

const MAX_RULES_READ_CHARS = 32_000;
const MAX_RULES_PROMPT_CHARS = 8_000;
const MAX_CUSTOM_CMD_FILES = 50;
const MAX_CUSTOM_CMD_BYTES = 32_768;

function writeFileAtomic(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

function safeReadUtf8(filePath: string, maxChars = MAX_RULES_READ_CHARS): string {
  try {
    if (!fs.existsSync(filePath)) return "";
    const st = fs.statSync(filePath);
    if (!st.isFile()) return "";
    const raw = fs.readFileSync(filePath, "utf8");
    return raw.length > maxChars ? raw.slice(0, maxChars) : raw;
  } catch {
    return "";
  }
}

export function getGlobalRulesPath(): string {
  return path.join(getAppDataDir(), "AGENTS.md");
}

export function getProjectRules(
  project: Project,
  requestedFileName?: string
): ProjectRulesDocument {
  const root = project.path;
  const availableFiles = PROJECT_RULE_CANDIDATES.map((fileName) => {
    const filePath = path.join(root, fileName);
    let exists = false;
    try {
      exists = fs.existsSync(filePath) && fs.statSync(filePath).isFile();
    } catch {
      exists = false;
    }
    return { fileName, filePath, exists };
  });

  const cleanRequested = String(requestedFileName ?? "").trim();
  const active =
    (cleanRequested ? availableFiles.find((f) => f.fileName === cleanRequested) : undefined) ??
    availableFiles.find((f) => f.exists) ??
    availableFiles[0];
  let updatedAt: string | null = null;
  if (active.exists) {
    try {
      updatedAt = fs.statSync(active.filePath).mtime.toISOString();
    } catch {
      updatedAt = null;
    }
  }

  const globalFilePath = getGlobalRulesPath();
  let globalExists = false;
  try {
    globalExists = fs.existsSync(globalFilePath) && fs.statSync(globalFilePath).isFile();
  } catch {
    globalExists = false;
  }

  return {
    projectId: project.id,
    fileName: active.fileName,
    filePath: active.filePath,
    exists: active.exists,
    content: active.exists ? safeReadUtf8(active.filePath) : "",
    updatedAt,
    availableFiles,
    globalFilePath,
    globalContent: globalExists ? safeReadUtf8(globalFilePath) : "",
    globalExists,
  };
}

export function saveProjectRules(
  project: Project,
  opts: {
    target: "project" | "global";
    fileName?: string;
    content: string;
  }
): ProjectRulesDocument {
  const cleanContent = String(opts.content ?? "").replace(/\r\n/g, "\n");
  if (opts.target === "global") {
    writeFileAtomic(getGlobalRulesPath(), cleanContent);
    return getProjectRules(project, opts.fileName);
  }

  const requested = String(opts.fileName ?? "").trim() as AllowedRuleFileName;
  const current = getProjectRules(project);
  const chosenFileName: AllowedRuleFileName = PROJECT_RULE_CANDIDATES.includes(requested)
    ? requested
    : (current.fileName as AllowedRuleFileName);

  const targetPath = path.join(project.path, chosenFileName);
  writeFileAtomic(targetPath, cleanContent);
  return getProjectRules(project, chosenFileName);
}

export async function generateInitialProjectRules(
  project: Project,
  provider?: AgentProvider | null
): Promise<ProjectRulesDocument> {
  const root = project.path;
  const stackLines: string[] = [];
  const scriptLines: string[] = [];
  const topEntries: string[] = [];

  try {
    const dirents = fs.readdirSync(root, { withFileTypes: true });
    for (const d of dirents) {
      if (d.name.startsWith(".") && d.name !== ".bldy") continue;
      if (["node_modules", "dist", "build", "target", ".next", "__pycache__", ".venv"].includes(d.name)) {
        continue;
      }
      topEntries.push(d.isDirectory() ? `${d.name}/` : d.name);
      if (topEntries.length >= 24) break;
    }
  } catch {
    // ignore
  }

  const pkgPath = path.join(root, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        name?: string;
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      const notable = [
        "react",
        "next",
        "vite",
        "typescript",
        "tailwindcss",
        "express",
        "hono",
        "fastify",
        "prisma",
        "drizzle-orm",
        "playwright",
        "@playwright/test",
        "vitest",
        "jest",
        "electron",
      ].filter((d) => d in allDeps);
      if (notable.length > 0) {
        stackLines.push(`- Node.js / TypeScript stack: ${notable.join(", ")}`);
      }
      for (const [k, v] of Object.entries(pkg.scripts ?? {}).slice(0, 12)) {
        scriptLines.push(`- \`npm run ${k}\`: \`${v}\``);
      }
    } catch {
      // ignore malformed package.json
    }
  }

  if (fs.existsSync(path.join(root, "pyproject.toml")) || fs.existsSync(path.join(root, "requirements.txt"))) {
    stackLines.push("- Python project (`pyproject.toml` / `requirements.txt`)");
  }
  if (fs.existsSync(path.join(root, "Cargo.toml"))) {
    stackLines.push("- Rust project (`Cargo.toml`)");
  }
  if (fs.existsSync(path.join(root, "go.mod"))) {
    stackLines.push("- Go module (`go.mod`)");
  }

  const deterministicDoc = [
    `# ${project.name} Agent Instructions`,
    "",
    "This file defines persistent rules, conventions, and verification commands for AI agents working in this workspace (read automatically by Antigravity, Codex, and Claude-compatible tools).",
    "",
    "## Tech Stack & Layout",
    ...(stackLines.length > 0 ? stackLines : [`- Project type: ${project.kind}`]),
    ...(topEntries.length > 0 ? [`- Top-level entries: \`${topEntries.join("`, `")}\``] : []),
    "",
    "## Key Commands",
    ...(scriptLines.length > 0
      ? scriptLines
      : ["- Add your build, typecheck, lint, and test commands here."]),
    "",
    "## Engineering Conventions",
    "- Prefer focused, minimal diffs that match existing patterns and naming in this repository.",
    "- Run typecheck, build, and relevant tests after code changes before finishing.",
    "- Never commit secrets, `.env` files, or local temporary build artifacts.",
    "- Keep UI changes consistent with existing theme variables and responsive layouts.",
    "",
  ].join("\n");

  let finalDoc = deterministicDoc;

  // Optionally polish with fast headless model if connected
  if (provider) {
    try {
      const status = await provider.getStatus().catch(() => null);
      if (status?.authenticated) {
        const res = await provider.runHeadlessPrompt({
          projectId: project.id,
          cwd: root,
          effort: "low",
          timeoutMs: 18_000,
          prompt: `Tighten and refine this starter AGENTS.md for project "${project.name}". Keep it crisp, accurate, under 45 lines, with zero fluff and zero em dashes. Only mention tools/scripts actually present below. Return raw Markdown only.\n\n${deterministicDoc}`,
        });
        const trimmed = res.text
          .replace(/^```(?:markdown|md)?\s*/i, "")
          .replace(/\s*```$/, "")
          .replace(/\u2014/g, ", ")
          .trim();
        if (trimmed.length >= 120 && trimmed.startsWith("#")) {
          finalDoc = `${trimmed}\n`;
        }
      }
    } catch {
      // Fallback cleanly to deterministic scan
    }
  }

  const current = getProjectRules(project);
  const targetFileName = current.exists ? current.fileName : "AGENTS.md";
  return saveProjectRules(project, {
    target: "project",
    fileName: targetFileName,
    content: finalDoc,
  });
}

export function buildRulesPromptContext(project: Project): string {
  const doc = getProjectRules(project);
  const parts: string[] = [];
  if (doc.globalExists && doc.globalContent.trim()) {
    parts.push(
      `<global_user_rules path="${doc.globalFilePath}">\n${doc.globalContent
        .trim()
        .slice(0, Math.floor(MAX_RULES_PROMPT_CHARS / 2))}\n</global_user_rules>`
    );
  }
  // Inject all existing project rule files (AGENTS.md, CLAUDE.md, .bldy/RULES.md) in priority order instead of silently shadowing CLAUDE.md
  let remainingBudget = MAX_RULES_PROMPT_CHARS;
  for (const cand of doc.availableFiles) {
    if (!cand.exists || remainingBudget <= 200) continue;
    const raw = safeReadUtf8(cand.filePath).trim();
    if (!raw) continue;
    const clipped = raw.slice(0, remainingBudget);
    remainingBudget -= clipped.length;
    parts.push(`<project_rules_file path="${cand.fileName}">\n${clipped}\n</project_rules_file>`);
  }
  return parts.join("\n\n");
}

function parseCommandMarkdown(
  raw: string,
  fileName: string
): { name: string; description: string; template: string } {
  const slug = fileName
    .replace(/\.md$/i, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  let description = "";
  let body = raw.replace(/\r\n/g, "\n").trim();

  // Extract optional YAML frontmatter description
  const fmMatch = body.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2].trim();
    const descMatch = fm.match(/^description\s*:\s*["']?(.+?)["']?\s*$/m);
    if (descMatch) {
      description = descMatch[1].trim();
    }
  }

  if (!description) {
    const firstLine = body
      .split("\n")
      .map((l) => l.replace(/^#+\s*/, "").trim())
      .find((l) => l.length > 0);
    description = firstLine ? firstLine.slice(0, 90) : `Custom command /${slug}`;
  }

  return { name: slug, description, template: body };
}

export function listCustomSlashCommands(project: Project): CustomSlashCommand[] {
  const dirs: Array<{ dir: string; source: CustomSlashCommand["source"] }> = [
    { dir: path.join(project.path, ".bldy", "commands"), source: "project-bldy" },
    { dir: path.join(project.path, ".claude", "commands"), source: "project-claude" },
    { dir: path.join(getAppDataDir(), "commands"), source: "global" },
  ];

  const seen = new Set<string>();
  const results: CustomSlashCommand[] = [];

  for (const { dir, source } of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of entries) {
      if (!d.isFile() || !d.name.toLowerCase().endsWith(".md")) continue;
      if (results.length >= MAX_CUSTOM_CMD_FILES) break;
      const fullPath = path.join(dir, d.name);
      try {
        const st = fs.statSync(fullPath);
        if (st.size > MAX_CUSTOM_CMD_BYTES) continue;
        const raw = fs.readFileSync(fullPath, "utf8");
        const parsed = parseCommandMarkdown(raw, d.name);
        if (!parsed.name || !parsed.template || seen.has(parsed.name)) continue;
        seen.add(parsed.name);
        results.push({
          name: parsed.name,
          description: parsed.description,
          source,
          filePath: fullPath,
          template: parsed.template,
        });
      } catch {
        // skip unreadable command file
      }
    }
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}
