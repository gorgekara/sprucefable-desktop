import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ExpertCategory,
  ExpertCharacterId,
  ExpertConfig,
  ExpertDetail,
  ExpertReferenceDoc,
  ExpertRole,
  ExpertSummary,
  Project,
} from "../../shared/types.js";
import {
  getAppManagedProjectExpertsDir,
  getGlobalExpertsDir,
  HarnessDb,
} from "../db.js";
import {
  getStarterExpert,
  PROJECT_MANAGER_TEMPLATE,
  STARTER_EXPERTS,
} from "./starterLibrary.js";

const VALID_SLUG_RX = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const DEFAULT_MEMORY_PLACEHOLDER =
  "Project-specific decisions, conventions, and lessons learned will accumulate here.";

export function isValidSlug(slug: string): boolean {
  return typeof slug === "string" && VALID_SLUG_RX.test(slug);
}

export function assertValidSlug(slug: string): string {
  const trimmed = slug.trim().toLowerCase();
  if (!isValidSlug(trimmed)) {
    throw new Error(`Invalid expert slug: ${slug}`);
  }
  return trimmed;
}

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || `expert-${crypto.randomUUID().slice(0, 6)}`;
}

export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function stripDefaultMemoryBoilerplate(memory: string): string {
  return memory
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      if (t.startsWith("# Project Memory")) return false;
      if (t.includes(DEFAULT_MEMORY_PLACEHOLDER)) return false;
      return true;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function sanitizeFileName(name: string): string {
  const stem = path
    .basename(name, path.extname(name))
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return `${stem || "reference"}.md`;
}

export function getProjectExpertsRoot(project: Project): string {
  if (project.storeExpertsInRepo && fs.existsSync(project.path)) {
    const repoDir = path.join(project.path, ".harness", "experts");
    fs.mkdirSync(repoDir, { recursive: true });
    return repoDir;
  }
  return getAppManagedProjectExpertsDir(project.id);
}

function resolveSafeChild(parentDir: string, childName: string): string | null {
  if (!childName || childName.includes("/") || childName.includes("\\") || childName === "." || childName === "..") {
    return null;
  }
  const absParent = path.resolve(parentDir);
  let realParent = absParent;
  try {
    if (fs.existsSync(absParent)) {
      realParent = fs.realpathSync(absParent);
    }
  } catch {
    return null;
  }
  const candidate = path.resolve(realParent, childName);
  if (!candidate.startsWith(realParent + path.sep)) return null;
  if (fs.existsSync(candidate)) {
    try {
      const realCandidate = fs.realpathSync(candidate);
      if (!realCandidate.startsWith(realParent + path.sep)) return null;
      return realCandidate;
    } catch {
      return null;
    }
  }
  return candidate;
}

export interface ReferenceFrontmatter {
  title: string;
  sourceUrl: string | null;
  fetchedAt: string | null;
  sourceType: "web" | "upload" | "manual";
}

export function serializeReferenceMarkdown(
  meta: ReferenceFrontmatter,
  body: string
): string {
  const safeUrl = sanitizeHttpUrl(meta.sourceUrl);
  const lines = [
    "---",
    `title: ${JSON.stringify(meta.title)}`,
    `source_url: ${safeUrl ? JSON.stringify(safeUrl) : "null"}`,
    `fetched_at: ${meta.fetchedAt ? JSON.stringify(meta.fetchedAt) : "null"}`,
    `source_type: ${JSON.stringify(meta.sourceType)}`,
    "---",
    "",
    body.trim(),
    "",
  ];
  return lines.join("\n");
}

export function parseReferenceMarkdown(
  raw: string,
  fallbackTitle: string
): { meta: ReferenceFrontmatter; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return {
      meta: {
        title: fallbackTitle,
        sourceUrl: null,
        fetchedAt: null,
        sourceType: "manual",
      },
      body: raw,
    };
  }

  const header = match[1];
  const body = match[2] ?? "";
  const map: Record<string, string> = {};
  for (const line of header.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    map[key] = val;
  }

  const unquote = (v?: string): string | null => {
    if (!v || v === "null" || v === "undefined") return null;
    try {
      return String(JSON.parse(v));
    } catch {
      return v.replace(/^['"]|['"]$/g, "");
    }
  };

  const st = unquote(map.source_type);
  const sourceType: ReferenceFrontmatter["sourceType"] =
    st === "web" || st === "upload" || st === "manual" ? st : "manual";

  return {
    meta: {
      title: unquote(map.title) ?? fallbackTitle,
      sourceUrl: sanitizeHttpUrl(unquote(map.source_url)),
      fetchedAt: unquote(map.fetched_at),
      sourceType,
    },
    body,
  };
}

export function chunkMarkdown(text: string, maxChars = 2200, overlapChars = 220): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const blocks = normalized
    .split(/\n(?=#{1,3}\s)|\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = "";

  for (const block of blocks) {
    if ((current + "\n\n" + block).length <= maxChars) {
      current = current ? `${current}\n\n${block}` : block;
      continue;
    }

    if (current) {
      chunks.push(current);
      const tail = current.slice(-overlapChars);
      current = tail ? `${tail}\n\n${block}` : block;
    } else {
      current = block;
    }

    while (current.length > maxChars) {
      chunks.push(current.slice(0, maxChars));
      current = current.slice(maxChars - overlapChars);
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }
  return chunks;
}

export class ExpertStore {
  constructor(private readonly db: HarnessDb) {}

  public ensureProjectManager(project: Project): ExpertDetail {
    const root = getProjectExpertsRoot(project);
    if (fs.existsSync(root)) {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !isValidSlug(entry.name)) continue;
        const safeDir = resolveSafeChild(root, entry.name);
        if (!safeDir) continue;
        const detail = this.readExpertFromDir(safeDir);
        if (detail?.role === "manager") {
          return detail;
        }
      }
    }
    return this.createOrUpdateExpert(project, {
      slug: PROJECT_MANAGER_TEMPLATE.slug,
      name: PROJECT_MANAGER_TEMPLATE.name,
      role: "manager",
      field: PROJECT_MANAGER_TEMPLATE.field,
      summary: PROJECT_MANAGER_TEMPLATE.summary,
      category: PROJECT_MANAGER_TEMPLATE.category,
      color: PROJECT_MANAGER_TEMPLATE.color,
      avatar: PROJECT_MANAGER_TEMPLATE.avatar,
      triggers: PROJECT_MANAGER_TEMPLATE.triggers,
      autoConsult: true,
      playbook: PROJECT_MANAGER_TEMPLATE.playbook,
    });
  }

  public getProjectManager(project: Project): ExpertDetail {
    return this.ensureProjectManager(project);
  }

  public listProjectExperts(project: Project): ExpertSummary[] {
    this.ensureProjectManager(project);
    const root = getProjectExpertsRoot(project);
    if (!fs.existsSync(root)) return [];

    const dirs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && isValidSlug(d.name))
      .map((d) => d.name);

    const summaries: ExpertSummary[] = [];
    for (const slug of dirs) {
      const safeDir = resolveSafeChild(root, slug);
      if (!safeDir) continue;
      const summary = this.readExpertSummaryFromDir(safeDir);
      if (summary) {
        summaries.push(summary);
      }
    }

    return summaries.sort((a, b) => {
      if (a.role !== b.role) return a.role === "manager" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  public getProjectExpert(project: Project, slug: string): ExpertDetail | null {
    if (!isValidSlug(slug)) return null;
    const root = getProjectExpertsRoot(project);
    const safeDir = resolveSafeChild(root, slug);
    if (!safeDir || !fs.existsSync(safeDir)) return null;
    return this.readExpertFromDir(safeDir);
  }

  public resolveUniqueSlug(project: Project, desired: string): string {
    const base = slugify(desired);
    let candidate = base === "project-manager" ? `${base}-specialist` : base;
    let counter = 2;
    while (this.getProjectExpert(project, candidate)) {
      candidate = `${base.slice(0, 42)}-${counter}`;
      counter++;
    }
    return candidate;
  }

  public createOrUpdateExpert(
    project: Project,
    input: {
      slug?: string;
      name: string;
      role?: ExpertRole;
      field: string;
      summary: string;
      category?: ExpertCategory;
      color?: string;
      avatar?: ExpertCharacterId;
      triggers?: string[];
      autoConsult?: boolean;
      preferredModel?: string | null;
      preferredThoughtLevel?: string | null;
      playbook?: string;
      memory?: string;
    }
  ): ExpertDetail {
    const root = getProjectExpertsRoot(project);
    const slug = input.slug ? slugify(input.slug) : slugify(input.name);
    const dir = resolveSafeChild(root, slug);
    if (!dir) {
      throw new Error(`Invalid expert slug: ${slug}`);
    }
    const refsDir = path.join(dir, "references");
    fs.mkdirSync(refsDir, { recursive: true });

    const existing = this.readExpertFromDir(dir);
    const now = new Date().toISOString();
    const resolvedRole: ExpertRole =
      existing?.role === "manager"
        ? "manager"
        : input.role ?? (slug === "project-manager" ? "manager" : "specialist");

    const config: ExpertConfig = {
      id: existing?.id ?? crypto.randomUUID(),
      slug,
      name: input.name.trim(),
      role: resolvedRole,
      field: input.field.trim(),
      summary: input.summary.trim(),
      category: input.category ?? existing?.category ?? "general",
      color: input.color ?? existing?.color ?? pickColorForSlug(slug),
      avatar: input.avatar ?? existing?.avatar,
      triggers:
        input.triggers !== undefined
          ? normalizeTriggers(input.triggers)
          : existing?.triggers ?? deriveTriggers(input.name, input.field),
      autoConsult: input.autoConsult ?? existing?.autoConsult ?? true,
      preferredModel:
        input.preferredModel !== undefined
          ? input.preferredModel
          : existing?.preferredModel ?? null,
      preferredThoughtLevel:
        input.preferredThoughtLevel !== undefined
          ? input.preferredThoughtLevel
          : existing?.preferredThoughtLevel ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    fs.writeFileSync(path.join(dir, "expert.json"), JSON.stringify(config, null, 2), "utf8");

    const playbookPath = path.join(dir, "playbook.md");
    if (input.playbook !== undefined) {
      fs.writeFileSync(playbookPath, input.playbook, "utf8");
    } else if (!fs.existsSync(playbookPath)) {
      fs.writeFileSync(
        playbookPath,
        `# ${config.name} Playbook\n\n## Field\n${config.field}\n\n## Core Guidance\n${config.summary}\n`,
        "utf8"
      );
    }

    const memoryPath = path.join(dir, "memory.md");
    if (input.memory !== undefined) {
      fs.writeFileSync(memoryPath, input.memory, "utf8");
    } else if (!fs.existsSync(memoryPath)) {
      fs.writeFileSync(memoryPath, buildBlankMemoryTemplate(config.name), "utf8");
    }

    const detail = this.readExpertFromDir(dir)!;
    this.reindexExpert(project, detail);
    return detail;
  }

  public installStarterExperts(project: Project, slugs: string[]): ExpertDetail[] {
    const installed: ExpertDetail[] = [this.ensureProjectManager(project)];
    for (const slug of slugs) {
      if (slug === PROJECT_MANAGER_TEMPLATE.slug) continue;
      const template = getStarterExpert(slug);
      if (!template) continue;
      const existing = this.getProjectExpert(project, template.slug);
      if (existing) {
        installed.push(existing);
        continue;
      }
      installed.push(
        this.createOrUpdateExpert(project, {
          slug: template.slug,
          name: template.name,
          role: template.role,
          field: template.field,
          summary: template.summary,
          category: template.category,
          color: template.color,
          avatar: template.avatar,
          triggers: template.triggers,
          autoConsult: true,
          playbook: template.playbook,
        })
      );
    }
    return installed;
  }

  public upgradeStarterExperts(
    project: Project,
    slugs?: string[]
  ): { upgraded: ExpertDetail[]; skipped: number; experts: ExpertSummary[] } {
    this.ensureProjectManager(project);
    const targetSlugSet =
      Array.isArray(slugs) && slugs.length > 0
        ? new Set(slugs.map((s) => s.trim().toLowerCase()).filter(Boolean))
        : null;

    const upgraded: ExpertDetail[] = [];
    let skipped = 0;

    for (const template of STARTER_EXPERTS) {
      if (targetSlugSet && !targetSlugSet.has(template.slug)) continue;
      const existing = this.getProjectExpert(project, template.slug);
      if (!existing) continue;

      const normalizedTemplateTriggers = normalizeTriggers(template.triggers);
      const mergedTriggers = normalizeTriggers([...normalizedTemplateTriggers, ...existing.triggers]);
      const resolvedAvatar = existing.avatar ?? template.avatar;
      const isAlreadyCurrent =
        existing.playbook.trim() === template.playbook.trim() &&
        existing.summary === template.summary &&
        existing.field === template.field &&
        existing.category === template.category &&
        existing.avatar === resolvedAvatar &&
        normalizedTemplateTriggers.every((t) => existing.triggers.includes(t));

      if (isAlreadyCurrent) {
        skipped++;
        continue;
      }

      const updated = this.createOrUpdateExpert(project, {
        slug: existing.slug,
        name: existing.name,
        role: existing.role,
        field: template.field,
        summary: template.summary,
        category: template.category,
        color: existing.color,
        avatar: resolvedAvatar,
        triggers: mergedTriggers,
        autoConsult: existing.autoConsult,
        preferredModel: existing.preferredModel,
        preferredThoughtLevel: existing.preferredThoughtLevel,
        playbook: template.playbook,
      });
      upgraded.push(updated);
    }

    return {
      upgraded,
      skipped,
      experts: this.listProjectExperts(project),
    };
  }

  public deleteExpert(project: Project, slug: string): void {
    const safeSlug = assertValidSlug(slug);
    const existing = this.getProjectExpert(project, safeSlug);
    if (!existing) return;
    if (existing.role === "manager") {
      throw new Error("Every project team requires a Project Manager at the top.");
    }
    const root = getProjectExpertsRoot(project);
    const dir = resolveSafeChild(root, safeSlug);
    if (!dir) return;
    fs.rmSync(dir, { recursive: true, force: true });
    this.db.deleteExpertChunks(project.id, safeSlug);
  }

  public saveReference(
    project: Project,
    slug: string,
    fileName: string,
    meta: ReferenceFrontmatter,
    body: string,
    options?: { overwrite?: boolean }
  ): ExpertDetail {
    const safeSlug = assertValidSlug(slug);
    const expert = this.getProjectExpert(project, safeSlug);
    if (!expert) throw new Error(`Expert not found: ${safeSlug}`);

    const refsDir = path.join(expert.storagePath, "references");
    fs.mkdirSync(refsDir, { recursive: true });

    let safeName = sanitizeFileName(fileName);
    if (!options?.overwrite) {
      const baseStem = safeName.replace(/\.md$/i, "");
      let counter = 2;
      while (fs.existsSync(path.join(refsDir, safeName))) {
        // Allow updating the same URL in place cleanly
        if (meta.sourceUrl) {
          try {
            const existingRaw = fs.readFileSync(path.join(refsDir, safeName), "utf8");
            const existingMeta = parseReferenceMarkdown(existingRaw, baseStem).meta;
            if (existingMeta.sourceUrl === sanitizeHttpUrl(meta.sourceUrl)) {
              break;
            }
          } catch {
            // fall through to dedup suffix
          }
        }
        safeName = `${baseStem.slice(0, 56)}-${counter}.md`;
        counter++;
      }
    }

    const target = resolveSafeChild(refsDir, safeName);
    if (!target) throw new Error("Invalid reference filename.");

    const serialized = serializeReferenceMarkdown(meta, body);
    fs.writeFileSync(target, serialized, "utf8");

    const updated = this.getProjectExpert(project, safeSlug)!;
    this.reindexExpert(project, updated);
    return updated;
  }

  public readReferenceContent(
    project: Project,
    slug: string,
    fileName: string
  ): { meta: ReferenceFrontmatter; body: string } | null {
    if (!isValidSlug(slug)) return null;
    const expert = this.getProjectExpert(project, slug);
    if (!expert) return null;
    const refsDir = path.join(expert.storagePath, "references");
    const target = resolveSafeChild(refsDir, fileName);
    if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) return null;
    const raw = fs.readFileSync(target, "utf8");
    return parseReferenceMarkdown(raw, path.basename(fileName, ".md"));
  }

  public deleteReference(project: Project, slug: string, fileName: string): ExpertDetail {
    const safeSlug = assertValidSlug(slug);
    const expert = this.getProjectExpert(project, safeSlug);
    if (!expert) throw new Error(`Expert not found: ${safeSlug}`);
    const refsDir = path.join(expert.storagePath, "references");
    const target = resolveSafeChild(refsDir, fileName);
    if (target && fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
    }
    const updated = this.getProjectExpert(project, safeSlug)!;
    this.reindexExpert(project, updated);
    return updated;
  }

  public appendMemory(project: Project, slug: string, note: string): ExpertDetail {
    const safeSlug = assertValidSlug(slug);
    const expert = this.getProjectExpert(project, safeSlug);
    if (!expert) throw new Error(`Expert not found: ${safeSlug}`);
    const clean = note.trim();
    if (!clean) return expert;

    const stamp = new Date().toISOString().slice(0, 10);
    const existingBody = stripDefaultMemoryBoilerplate(expert.memory);
    const header = `# Project Memory (${expert.name})`;
    const nextMemory = existingBody
      ? `${header}\n\n${existingBody}\n\n### ${stamp}\n${clean}\n`
      : `${header}\n\n### ${stamp}\n${clean}\n`;
    fs.writeFileSync(path.join(expert.storagePath, "memory.md"), nextMemory, "utf8");

    const updated = this.getProjectExpert(project, safeSlug)!;
    this.reindexExpert(project, updated);
    return updated;
  }

  public clearMemory(project: Project, slug: string): ExpertDetail {
    const safeSlug = assertValidSlug(slug);
    const expert = this.getProjectExpert(project, safeSlug);
    if (!expert) throw new Error(`Expert not found: ${safeSlug}`);
    fs.writeFileSync(
      path.join(expert.storagePath, "memory.md"),
      buildBlankMemoryTemplate(expert.name),
      "utf8"
    );
    const updated = this.getProjectExpert(project, safeSlug)!;
    this.reindexExpert(project, updated);
    return updated;
  }

  public saveExpertToGlobalLibrary(project: Project, slug: string): void {
    const safeSlug = assertValidSlug(slug);
    const expert = this.getProjectExpert(project, safeSlug);
    if (!expert) throw new Error(`Expert not found: ${safeSlug}`);
    const globalRoot = getGlobalExpertsDir();
    const targetDir = resolveSafeChild(globalRoot, expert.slug);
    if (!targetDir) throw new Error(`Invalid expert slug: ${expert.slug}`);

    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(targetDir, "references"), { recursive: true });

    // Copy config, playbook, and references while stripping private project memory
    const safeConfig: ExpertConfig = {
      id: expert.id,
      slug: expert.slug,
      name: expert.name,
      role: expert.role === "manager" ? "specialist" : expert.role,
      field: expert.field,
      summary: expert.summary,
      category: expert.category,
      color: expert.color,
      avatar: expert.avatar,
      triggers: expert.triggers,
      autoConsult: expert.autoConsult,
      preferredModel: expert.preferredModel,
      preferredThoughtLevel: expert.preferredThoughtLevel,
      createdAt: expert.createdAt,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.join(targetDir, "expert.json"),
      JSON.stringify(safeConfig, null, 2),
      "utf8"
    );
    fs.writeFileSync(path.join(targetDir, "playbook.md"), expert.playbook, "utf8");
    fs.writeFileSync(
      path.join(targetDir, "memory.md"),
      buildBlankMemoryTemplate(expert.name),
      "utf8"
    );

    const srcRefsDir = path.join(expert.storagePath, "references");
    if (fs.existsSync(srcRefsDir)) {
      for (const entry of fs.readdirSync(srcRefsDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const srcRef = resolveSafeChild(srcRefsDir, entry.name);
        const dstRef = resolveSafeChild(path.join(targetDir, "references"), entry.name);
        if (srcRef && dstRef) {
          fs.copyFileSync(srcRef, dstRef);
        }
      }
    }
  }

  public getGlobalExpert(slug: string): ExpertDetail | null {
    const dir = resolveSafeChild(getGlobalExpertsDir(), assertValidSlug(slug));
    return dir ? this.readExpertFromDir(dir) : null;
  }

  public listGlobalExperts(): ExpertSummary[] {
    const root = getGlobalExpertsDir();
    if (!fs.existsSync(root)) return [];
    const out: ExpertSummary[] = [];
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory() || !isValidSlug(d.name)) continue;
      const safeDir = resolveSafeChild(root, d.name);
      if (!safeDir) continue;
      const summary = this.readExpertSummaryFromDir(safeDir);
      if (summary) out.push(summary);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  public deleteGlobalExpert(slug: string): void {
    const safeSlug = assertValidSlug(slug);
    const targetDir = resolveSafeChild(getGlobalExpertsDir(), safeSlug);
    if (!targetDir || !fs.existsSync(targetDir)) {
      throw new Error(`Global expert not found: ${safeSlug}`);
    }
    fs.rmSync(targetDir, { recursive: true, force: true });
  }

  public importGlobalExpertToProject(project: Project, slug: string): ExpertDetail {
    const safeSlug = assertValidSlug(slug);
    const srcDir = resolveSafeChild(getGlobalExpertsDir(), safeSlug);
    if (!srcDir || !fs.existsSync(srcDir)) {
      throw new Error(`Global expert not found: ${safeSlug}`);
    }
    const targetSlug =
      safeSlug === "project-manager" ? this.resolveUniqueSlug(project, "project-manager-imported") : safeSlug;
    const dstDir = resolveSafeChild(getProjectExpertsRoot(project), targetSlug);
    if (!dstDir) throw new Error(`Invalid target slug: ${targetSlug}`);

    fs.rmSync(dstDir, { recursive: true, force: true });
    fs.cpSync(srcDir, dstDir, { recursive: true, dereference: false });

    const detail = this.readExpertFromDir(dstDir);
    if (!detail) {
      fs.rmSync(dstDir, { recursive: true, force: true });
      throw new Error(`Global expert pack "${safeSlug}" is corrupted.`);
    }
    // Ensure imported expert has valid slug/role matching destination
    if (detail.slug !== targetSlug || detail.role === "manager") {
      const updatedCfg: ExpertConfig = {
        id: detail.id,
        slug: targetSlug,
        name: detail.name,
        role: "specialist",
        field: detail.field,
        summary: detail.summary,
        category: detail.category,
        color: detail.color,
        avatar: detail.avatar,
        triggers: detail.triggers,
        autoConsult: detail.autoConsult,
        preferredModel: detail.preferredModel,
        preferredThoughtLevel: detail.preferredThoughtLevel,
        createdAt: detail.createdAt,
        updatedAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(dstDir, "expert.json"), JSON.stringify(updatedCfg, null, 2), "utf8");
    }
    const finalDetail = this.readExpertFromDir(dstDir)!;
    this.reindexExpert(project, finalDetail);
    return finalDetail;
  }

  public migrateProjectExpertsStorage(oldProject: Project, newProject: Project): void {
    const oldRoot = getProjectExpertsRoot(oldProject);
    const newRoot = getProjectExpertsRoot(newProject);
    if (path.resolve(oldRoot) === path.resolve(newRoot)) return;
    fs.mkdirSync(newRoot, { recursive: true });
    if (fs.existsSync(oldRoot)) {
      for (const entry of fs.readdirSync(oldRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !isValidSlug(entry.name)) continue;
        const src = resolveSafeChild(oldRoot, entry.name);
        const dst = resolveSafeChild(newRoot, entry.name);
        if (!src || !dst) continue;
        // Overwrite stale destination copies so toggling repo storage preserves latest edits
        fs.cpSync(src, dst, { recursive: true, force: true, dereference: false });
      }
    }
    this.reindexProject(newProject);
  }

  public reindexProject(project: Project): void {
    this.db.deleteAllProjectExpertChunks(project.id);
    const experts = this.listProjectExperts(project);
    for (const s of experts) {
      const detail = this.getProjectExpert(project, s.slug);
      if (detail) this.reindexExpert(project, detail);
    }
  }

  public reindexExpert(project: Project, detail: ExpertDetail): void {
    const chunks: Array<{
      sourceKind: "playbook" | "reference" | "memory";
      fileName: string;
      title: string;
      sourceUrl: string | null;
      body: string;
    }> = [];

    for (const part of chunkMarkdown(detail.playbook)) {
      chunks.push({
        sourceKind: "playbook",
        fileName: "playbook.md",
        title: `${detail.name} Playbook`,
        sourceUrl: null,
        body: part,
      });
    }

    const cleanMem = stripDefaultMemoryBoilerplate(detail.memory);
    for (const part of chunkMarkdown(cleanMem)) {
      chunks.push({
        sourceKind: "memory",
        fileName: "memory.md",
        title: `${detail.name} Project Memory`,
        sourceUrl: null,
        body: part,
      });
    }

    const refsDir = path.join(detail.storagePath, "references");
    if (fs.existsSync(refsDir)) {
      for (const file of fs.readdirSync(refsDir)) {
        if (!file.endsWith(".md") && !file.endsWith(".txt")) continue;
        const full = resolveSafeChild(refsDir, file);
        if (!full || !fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
        const raw = fs.readFileSync(full, "utf8");
        const { meta, body } = parseReferenceMarkdown(raw, path.basename(file, path.extname(file)));
        for (const part of chunkMarkdown(body)) {
          chunks.push({
            sourceKind: "reference",
            fileName: file,
            title: meta.title,
            sourceUrl: meta.sourceUrl,
            body: part,
          });
        }
      }
    }

    this.db.replaceExpertChunks(project.id, detail.slug, chunks);
  }

  private readExpertSummaryFromDir(dir: string): ExpertSummary | null {
    const configPath = resolveSafeChild(dir, "expert.json");
    if (!configPath || !fs.existsSync(configPath)) return null;
    try {
      const config = JSON.parse(fs.readFileSync(configPath, "utf8")) as ExpertConfig;
      const dirSlug = path.basename(dir);
      const safeSlug = isValidSlug(config.slug) ? config.slug : dirSlug;
      if (!isValidSlug(safeSlug)) return null;

      const playbookPath = resolveSafeChild(dir, "playbook.md");
      const memoryPath = resolveSafeChild(dir, "memory.md");
      const playbookBytes =
        playbookPath && fs.existsSync(playbookPath) ? fs.statSync(playbookPath).size : 0;
      const memoryBytes =
        memoryPath && fs.existsSync(memoryPath) ? fs.statSync(memoryPath).size : 0;

      let referenceCount = 0;
      const refsDir = path.join(dir, "references");
      if (fs.existsSync(refsDir)) {
        for (const entry of fs.readdirSync(refsDir, { withFileTypes: true })) {
          if (entry.isFile() && (entry.name.endsWith(".md") || entry.name.endsWith(".txt"))) {
            referenceCount++;
          }
        }
      }

      return {
        ...config,
        slug: safeSlug,
        role: config.role ?? (safeSlug === "project-manager" ? "manager" : "specialist"),
        referenceCount,
        playbookBytes,
        memoryBytes,
      };
    } catch {
      return null;
    }
  }

  private readExpertFromDir(dir: string): ExpertDetail | null {
    const configPath = resolveSafeChild(dir, "expert.json");
    if (!configPath || !fs.existsSync(configPath)) return null;
    try {
      const config = JSON.parse(fs.readFileSync(configPath, "utf8")) as ExpertConfig;
      const dirSlug = path.basename(dir);
      const safeSlug = isValidSlug(config.slug) ? config.slug : dirSlug;
      if (!isValidSlug(safeSlug)) return null;

      const playbookPath = resolveSafeChild(dir, "playbook.md");
      const memoryPath = resolveSafeChild(dir, "memory.md");
      const playbook =
        playbookPath && fs.existsSync(playbookPath) ? fs.readFileSync(playbookPath, "utf8") : "";
      const memory =
        memoryPath && fs.existsSync(memoryPath) ? fs.readFileSync(memoryPath, "utf8") : "";

      const refsDir = path.join(dir, "references");
      const references: ExpertReferenceDoc[] = [];
      if (fs.existsSync(refsDir)) {
        for (const entry of fs.readdirSync(refsDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          if (!entry.name.endsWith(".md") && !entry.name.endsWith(".txt")) continue;
          const full = resolveSafeChild(refsDir, entry.name);
          if (!full) continue;
          const stat = fs.statSync(full);
          if (!stat.isFile()) continue;
          const raw = fs.readFileSync(full, "utf8");
          const { meta, body } = parseReferenceMarkdown(
            raw,
            path.basename(entry.name, path.extname(entry.name))
          );
          references.push({
            fileName: entry.name,
            title: meta.title,
            sourceUrl: meta.sourceUrl,
            fetchedAt: meta.fetchedAt,
            sourceType: meta.sourceType,
            sizeBytes: stat.size,
            preview: body.trim().slice(0, 260),
          });
        }
      }

      references.sort((a, b) => a.title.localeCompare(b.title));

      return {
        ...config,
        slug: safeSlug,
        role: config.role ?? (safeSlug === "project-manager" ? "manager" : "specialist"),
        referenceCount: references.length,
        playbookBytes: Buffer.byteLength(playbook, "utf8"),
        memoryBytes: Buffer.byteLength(memory, "utf8"),
        playbook,
        memory,
        references,
        storagePath: dir,
      };
    } catch {
      return null;
    }
  }

  private toSummary(detail: ExpertDetail): ExpertSummary {
    return {
      id: detail.id,
      slug: detail.slug,
      name: detail.name,
      role: detail.role,
      field: detail.field,
      summary: detail.summary,
      category: detail.category,
      color: detail.color,
      avatar: detail.avatar,
      triggers: detail.triggers,
      autoConsult: detail.autoConsult,
      preferredModel: detail.preferredModel,
      preferredThoughtLevel: detail.preferredThoughtLevel,
      createdAt: detail.createdAt,
      updatedAt: detail.updatedAt,
      referenceCount: detail.referenceCount,
      playbookBytes: detail.playbookBytes,
      memoryBytes: detail.memoryBytes,
    };
  }
}

function buildBlankMemoryTemplate(expertName: string): string {
  return `# Project Memory (${expertName})\n\n${DEFAULT_MEMORY_PLACEHOLDER}\n`;
}

const DOMAIN_COLORS = [
  "#2563EB",
  "#059669",
  "#7C3AED",
  "#0891B2",
  "#DB2777",
  "#D97706",
  "#DC2626",
  "#0D9488",
  "#4F46E5",
];

function pickColorForSlug(slug: string): string {
  let hash = 0;
  for (let i = 0; i < slug.length; i++) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  }
  return DOMAIN_COLORS[hash % DOMAIN_COLORS.length];
}

function normalizeTriggers(triggers: string[]): string[] {
  return Array.from(
    new Set(
      triggers
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 60);
}

function deriveTriggers(name: string, field: string): string[] {
  return normalizeTriggers(
    `${name} ${field}`
      .toLowerCase()
      .replace(/[^a-z0-9+#.-]+/g, " ")
      .split(/\s+/)
  );
}
