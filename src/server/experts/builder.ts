import crypto from "node:crypto";
import type {
  ExpertBuildProgress,
  ExpertCategory,
  ExpertDetail,
  Project,
} from "../../shared/types.js";
import type { AgentProvider } from "../providers/types.js";
import { fetchUrlAsMarkdown } from "./ingest.js";
import { ExpertStore } from "./store.js";

export interface BuildExpertInput {
  project: Project;
  field: string;
  name?: string;
  category?: ExpertCategory;
  seedUrls?: string[];
  notes?: string;
  fetchWebDocs?: boolean;
}

interface DiscoverySchemaResult {
  name: string;
  summary: string;
  category: ExpertCategory;
  triggers: string[];
  doc_urls: Array<{ url: string; title: string; reason: string }>;
}

const DISCOVERY_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    name: { type: "string" },
    summary: { type: "string" },
    category: {
      type: "string",
      enum: [
        "web",
        "mobile",
        "desktop",
        "backend",
        "design",
        "security",
        "qa",
        "devops",
        "performance",
        "ai",
        "growth",
        "product",
        "general",
      ],
    },
    triggers: {
      type: "array",
      items: { type: "string" },
    },
    doc_urls: {
      type: "array",
      items: {
        type: "object",
        properties: {
          url: { type: "string" },
          title: { type: "string" },
          reason: { type: "string" },
        },
        required: ["url", "title", "reason"],
      },
    },
  },
  required: ["name", "summary", "category", "triggers", "doc_urls"],
};

export async function buildWebGroundedExpert(
  input: BuildExpertInput,
  deps: {
    store: ExpertStore;
    provider: AgentProvider;
    onProgress: (progress: ExpertBuildProgress) => void;
  }
): Promise<ExpertDetail> {
  const jobId = crypto.randomUUID();
  const { project } = input;
  const { store, provider, onProgress } = deps;
  const fetchWebDocs = input.fetchWebDocs !== false;

  const emit = (patch: Omit<ExpertBuildProgress, "jobId" | "projectId">) => {
    onProgress({ jobId, projectId: project.id, ...patch });
  };

  try {
    emit({
      stage: "discovering",
      message: `Researching official documentation and triggers for ${input.field}...`,
    });

    const seedList = (input.seedUrls ?? []).map((u) => u.trim()).filter(Boolean);
    let discovery: DiscoverySchemaResult;

    try {
      discovery = await provider.runStructuredPrompt<DiscoverySchemaResult>({
        projectId: project.id,
        cwd: project.path,
        model: "gemini-4-hydrogen-low",
        timeoutMs: 90000,
        jsonSchema: DISCOVERY_SCHEMA,
        prompt: [
          `We are creating a deep domain expert for a local project (${project.kind} project: "${project.name}").`,
          `Specialty requested: "${input.field}"`,
          input.name ? `Preferred display name: "${input.name}"` : "",
          input.notes ? `Additional user notes: ${input.notes}` : "",
          seedList.length > 0 ? `User-supplied URLs: ${seedList.join(", ")}` : "",
          fetchWebDocs
            ? "Use your web search tool to find 4 to 6 authoritative, publicly readable official documentation URLs, canonical guides, llms.txt, or raw Markdown documentation pages for this exact field. Prefer official vendor docs and clean readable pages over paywalled or login-gated sites."
            : "Return an empty doc_urls array because live web fetching is disabled.",
          "Provide a crisp expert name, a 1-sentence summary, the best category, and 15 to 25 specific lowercase routing trigger keywords/phrases.",
        ]
          .filter(Boolean)
          .join("\n"),
      });
    } catch {
      discovery = {
        name: input.name?.trim() || input.field.trim(),
        summary: `Specialist in ${input.field.trim()}.`,
        category: input.category ?? "general",
        triggers: input.field
          .toLowerCase()
          .replace(/[^a-z0-9+#.-]+/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 2),
        doc_urls: [],
      };
    }

    const displayName = input.name?.trim() || discovery.name || input.field.trim();
    const slug = store.resolveUniqueSlug(project, displayName);

    const candidateUrls = Array.from(
      new Set([
        ...seedList,
        ...(fetchWebDocs ? discovery.doc_urls.map((d) => d.url.trim()).filter(Boolean) : []),
      ])
    ).slice(0, 6);

    // Track whether we created a brand-new skeleton so we can roll back cleanly on fatal synthesis error
    let createdSkeleton = false;
    store.createOrUpdateExpert(project, {
      slug,
      name: displayName,
      role: "specialist",
      field: input.field.trim(),
      summary: discovery.summary || `Specialist in ${input.field.trim()}.`,
      category: input.category ?? discovery.category ?? "general",
      triggers: discovery.triggers,
      autoConsult: true,
    });
    createdSkeleton = true;

    const savedRefs: Array<{ fileName: string; title: string; sourceUrl: string; excerpt: string }> =
      [];

    if (candidateUrls.length > 0) {
      emit({
        stage: "fetching",
        message: `Fetching ${candidateUrls.length} official reference pages...`,
        urlsFound: candidateUrls,
        fetchedCount: 0,
        totalUrls: candidateUrls.length,
      });

      let fetchedCount = 0;
      for (const url of candidateUrls) {
        try {
          const doc = await fetchUrlAsMarkdown(url, { provider, projectId: project.id, cwd: project.path });
          store.saveReference(
            project,
            slug,
            doc.fileName,
            {
              title: doc.title,
              sourceUrl: doc.sourceUrl,
              fetchedAt: doc.fetchedAt,
              sourceType: "web",
            },
            doc.markdown
          );
          savedRefs.push({
            fileName: doc.fileName,
            title: doc.title,
            sourceUrl: url,
            excerpt: doc.markdown.slice(0, 2200),
          });
        } catch (err) {
          emit({
            stage: "fetching",
            message: `Skipped ${url} (${err instanceof Error ? err.message : "fetch error"})`,
            urlsFound: candidateUrls,
            fetchedCount,
            totalUrls: candidateUrls.length,
          });
        } finally {
          fetchedCount++;
          emit({
            stage: "fetching",
            message: `Fetched ${savedRefs.length} of ${candidateUrls.length} references...`,
            urlsFound: candidateUrls,
            fetchedCount,
            totalUrls: candidateUrls.length,
          });
        }
      }
    }

    emit({
      stage: "synthesizing",
      message: `Synthesizing deep ${displayName} playbook grounded in ${savedRefs.length} fetched docs...`,
      fetchedCount: savedRefs.length,
      totalUrls: candidateUrls.length,
    });

    const refDigest = savedRefs
      .map(
        (r, i) =>
          `### Reference ${i + 1}: ${r.title} (${r.fileName})\nSource: ${r.sourceUrl}\n${r.excerpt}`
      )
      .join("\n\n");

    let finalPlaybook = "";
    try {
      const synthesis = await provider.runHeadlessPrompt({
        projectId: project.id,
        cwd: project.path,
        model: "gemini-4-hydrogen-medium",
        timeoutMs: 120000,
        prompt: [
          `Write a comprehensive, deeply practical Markdown playbook (playbook.md) for a local project expert named "${displayName}" specializing in "${input.field}".`,
          `Project context: ${project.name} (${project.kind} project). ${project.description}`,
          input.notes ? `User notes: ${input.notes}` : "",
          refDigest
            ? `Ground your playbook in these freshly fetched official documentation excerpts and reference the filenames where helpful:\n\n${refDigest}`
            : "No external references were fetched; draw on deep practical engineering knowledge for this domain.",
          "",
          "Structure the playbook cleanly with these sections:",
          "1. # <Expert Name> Playbook",
          "2. ## Core Mental Models",
          "3. ## Architecture, APIs & Implementation Patterns",
          "4. ## Edge Cases & Verification Checklist",
          "5. ## Common Failure Modes & Anti-Patterns",
          "6. ## Reference Index (list the saved reference files and when to consult each)",
          "",
          "Rules: Be concrete, technical, high-signal, and concise. Avoid filler fluff. Never use em dashes. Return only the Markdown content.",
        ]
          .filter(Boolean)
          .join("\n"),
      });
      finalPlaybook = synthesis.text.trim();
    } catch (synthErr) {
      if (savedRefs.length === 0 && createdSkeleton) {
        try {
          store.deleteExpert(project, slug);
        } catch {
          // ignore cleanup failure
        }
        throw synthErr;
      }
      // Keep the expert if references were already saved, with a clean structured fallback playbook
      finalPlaybook = [
        `# ${displayName} Playbook`,
        "",
        `## Field`,
        input.field.trim(),
        "",
        `## Core Guidance`,
        discovery.summary || `Specialist in ${input.field.trim()}.`,
        "",
        `## Reference Index`,
        ...savedRefs.map((r) => `- **${r.title}** (\`${r.fileName}\`): ${r.sourceUrl}`),
      ].join("\n");
    }

    emit({
      stage: "indexing",
      message: "Indexing playbook and reference chunks into SQLite FTS5...",
    });

    const finalExpert = store.createOrUpdateExpert(project, {
      slug,
      name: displayName,
      field: input.field.trim(),
      summary: discovery.summary || `Specialist in ${input.field.trim()}.`,
      category: input.category ?? discovery.category ?? "general",
      triggers: discovery.triggers,
      autoConsult: true,
      playbook: finalPlaybook || undefined,
    });

    emit({
      stage: "done",
      message: `Created ${finalExpert.name} with ${finalExpert.referenceCount} indexed reference docs.`,
      expert: finalExpert,
      fetchedCount: savedRefs.length,
      totalUrls: candidateUrls.length,
    });

    return finalExpert;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit({
      stage: "error",
      message: `Failed to build expert: ${msg}`,
      error: msg,
    });
    throw err;
  }
}

export async function refreshExpertWebDocs(
  project: Project,
  slug: string,
  deps: { store: ExpertStore; provider: AgentProvider }
): Promise<{ expert: ExpertDetail; refreshed: number; failed: string[] }> {
  const expert = deps.store.getProjectExpert(project, slug);
  if (!expert) throw new Error(`Expert not found: ${slug}`);

  const webRefs = expert.references.filter((r) => r.sourceUrl);
  let refreshed = 0;
  const failed: string[] = [];

  for (const ref of webRefs) {
    if (!ref.sourceUrl) continue;
    try {
      const doc = await fetchUrlAsMarkdown(ref.sourceUrl, {
        provider: deps.provider,
        projectId: project.id,
        cwd: project.path,
      });
      deps.store.saveReference(
        project,
        slug,
        ref.fileName,
        {
          title: doc.title,
          sourceUrl: ref.sourceUrl,
          fetchedAt: doc.fetchedAt,
          sourceType: "web",
        },
        doc.markdown,
        { overwrite: true }
      );
      refreshed++;
    } catch (err) {
      failed.push(`${ref.sourceUrl}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const updated = deps.store.getProjectExpert(project, slug)!;
  return { expert: updated, refreshed, failed };
}
