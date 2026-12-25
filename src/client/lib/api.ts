import type {
  AnalyticsRange,
  RestoreSelection,
  RestoreHistoryEntry,
  RestorePreview,
  AppPreferences,
  ArchiveSearchResult,
  ArchivedThreadPreview,
  AutomationRun,
  AutomationSchedulePreview,
  AutomationScheduleType,
  AutomationTask,
  AutomationTaskKind,
  AutomationThreadMode,
  AutomationsSnapshot,
  ConsultationDepth,
  ContextCompactionSettings,
  CustomSlashCommand,
  ExpertCategory,
  ExpertCharacterId,
  ExpertDetail,
  ExpertSummary,
  ForumDiscussionDepth,
  ForumPost,
  ForumTopic,
  ForumTopicStatus,
  GeneratedFileItem,
  GitBranchDiffResponse,
  GitFileChange,
  GlobalSearchResponse,
  LiveTurnPlan,
  McpOverviewResponse,
  McpScope,
  McpServerInput,
  McpServerRecord,
  Message,
  MessageAttachment,
  OpenInAppTarget,
  PendingPermission,
  PlaywrightProjectStatus,
  Project,
  ProjectFileEntry,
  ProjectHandoffDocument,
  ProjectKind,
  ProjectRulesDocument,
  ProjectScriptItem,
  ProviderStatus,
  ProvidersOverview,
  QaUatJob,
  QueuedCommand,
  RunningServerItem,
  ServerWsEvent,
  SidebarThread,
  StarterExpertTemplate,
  SuggestedExpertTeam,
  TerminalRunSnapshot,
  Thread,
  UatCapabilities,
  UsageAnalyticsResponse,
  VoiceStatus,
} from "@shared/types";

export async function apiRequest<T>(
  url: string,
  init?: RequestInit & { timeoutMs?: number; retryTurn?: boolean }
): Promise<T> {
  const controller = new AbortController();
  const { signal, timeoutMs = 60000, retryTurn, ...options } = init ?? {};
  const cancel = () => controller.abort(signal?.reason);
  signal?.throwIfAborted();
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  let text: string;
  try {
    res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
        ...(init?.headers ?? {}),
      },
    });
    text = await res.text();
  } catch (err) {
    signal?.throwIfAborted();
    if (retryTurn) return apiRequest<T>(url, { ...init, retryTurn: false });
    if (controller.signal.aborted) {
      throw new Error("Request timed out. Check if the local SpruceFable server is responsive.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof data === "object" && data !== null && "error" in data
        ? String((data as { error: unknown }).error)
        : typeof data === "string" && data.trim()
          ? data.trim().slice(0, 240)
          : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export const api = {
  // Providers (Antigravity + Local Codex / ChatGPT)
  listProviders: (refresh = false) =>
    apiRequest<ProvidersOverview>(`/api/providers${refresh ? "?refresh=1" : ""}`),
  setActiveProvider: (providerId: string) =>
    apiRequest<ProvidersOverview>("/api/providers/active", {
      method: "POST",
      body: JSON.stringify({ providerId }),
    }),
  getProviderStatus: (refresh = false, providerId?: string) => {
    const base = providerId
      ? `/api/providers/${encodeURIComponent(providerId)}/status`
      : "/api/provider/status";
    return apiRequest<ProviderStatus>(`${base}${refresh ? "?refresh=1" : ""}`);
  },
  setBinaryPath: (binaryPath: string | null, providerId?: string) =>
    apiRequest<ProviderStatus>(
      providerId
        ? `/api/providers/${encodeURIComponent(providerId)}/binary-path`
        : "/api/provider/binary-path",
      {
        method: "POST",
        body: JSON.stringify({ binaryPath }),
      }
    ),
  startBrowserLogin: (providerId?: string) =>
    apiRequest<{ started: boolean; message: string }>(
      providerId
        ? `/api/providers/${encodeURIComponent(providerId)}/login/browser`
        : "/api/provider/login/browser",
      {
        method: "POST",
      }
    ),
  startManualLogin: (providerId?: string) =>
    apiRequest<{ authUrl: string; message: string }>(
      providerId
        ? `/api/providers/${encodeURIComponent(providerId)}/login/manual`
        : "/api/provider/login/manual",
      {
        method: "POST",
      }
    ),
  submitManualLoginCode: (code: string, providerId?: string) =>
    apiRequest<{ authenticated: boolean; message: string; status: ProviderStatus }>(
      providerId
        ? `/api/providers/${encodeURIComponent(providerId)}/login/manual/code`
        : "/api/provider/login/manual/code",
      {
        method: "POST",
        body: JSON.stringify({ code }),
      }
    ),
  logoutProvider: (providerId?: string) =>
    apiRequest<ProviderStatus>(
      providerId
        ? `/api/providers/${encodeURIComponent(providerId)}/logout`
        : "/api/provider/logout",
      { method: "POST" }
    ),
  reconnectProvider: (providerId?: string) =>
    apiRequest<ProviderStatus>(
      providerId
        ? `/api/providers/${encodeURIComponent(providerId)}/reconnect`
        : "/api/provider/reconnect",
      { method: "POST" }
    ),

  // Filesystem & Projects
  pickNativeFolder: (initialDir?: string, prompt?: string) =>
    apiRequest<{ path: string | null; paths?: string[] }>("/api/fs/pick-folder", {
      method: "POST",
      body: JSON.stringify({ initialDir, ...(prompt ? { prompt } : {}) }),
      timeoutMs: 130000,
    }),
  listDirectory: (targetPath?: string, includeHidden = false) => {
    const qs = new URLSearchParams();
    if (targetPath) qs.set("path", targetPath);
    if (includeHidden) qs.set("hidden", "1");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<{ currentPath: string; parentPath: string | null; entries: ProjectFileEntry[] }>(
      `/api/fs/list${suffix}`
    );
  },
  detectProject: (input: { path?: string; description?: string }) =>
    apiRequest<SuggestedExpertTeam & { resolvedPath: string; suggestedName: string }>(
      "/api/projects/detect",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  listProjects: () => apiRequest<Project[]>("/api/projects"),
  createProject: (input: {
    name?: string;
    path?: string;
    folders?: string[];
    kind?: ProjectKind;
    description?: string;
    expertSlugs?: string[];
    icon?: Project["icon"];
    storeExpertsInRepo?: boolean;
  }) =>
    apiRequest<{ project: Project; experts: ExpertDetail[]; alreadyExists?: boolean }>(
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    ),
  updateProject: (id: string, patch: Partial<Project>) =>
    apiRequest<Project>(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: string) =>
    apiRequest<{ ok: boolean; archived?: boolean; project?: Project }>(`/api/projects/${id}`, {
      method: "DELETE",
    }),
  purgeProject: (id: string) =>
    apiRequest<{ ok: boolean; deleted: boolean }>(`/api/projects/${id}?permanent=1`, {
      method: "DELETE",
    }),
  archiveProject: (id: string) =>
    apiRequest<{ ok: boolean; archived: boolean; project: Project }>(
      `/api/projects/${id}/archive`,
      { method: "POST" }
    ),
  restoreProject: (id: string) =>
    apiRequest<{ ok: boolean; project: Project }>(`/api/projects/${id}/restore`, {
      method: "POST",
    }),
  getArchiveCount: () => apiRequest<{ totalCount: number }>("/api/archive/count"),
  getArchivedThreadPreview: (threadId: string, limit = 100, offset = 0) =>
    apiRequest<ArchivedThreadPreview>(
      `/api/archive/threads/${encodeURIComponent(threadId)}?limit=${limit}&offset=${offset}`
    ),
  exportArchivedThread: (threadId: string, format: "markdown" | "json" = "markdown") =>
    apiRequest<{ threadId: string; title: string; totalMessages: number; markdown?: string }>(
      `/api/archive/threads/${encodeURIComponent(threadId)}/export?format=${format}`
    ),
  listPendingPermissions: () =>
    apiRequest<{ permissions: PendingPermission[] }>("/api/permissions"),
  purgeAllArchived: () =>
    apiRequest<{ ok: boolean; deletedProjects: number; deletedThreads: number }>(
      "/api/archive/purge",
      { method: "POST" }
    ),
  searchArchive: (q = "", kind: "all" | "projects" | "threads" = "all") => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set("q", q.trim());
    if (kind !== "all") qs.set("kind", kind);
    const suffix = qs.toString();
    return apiRequest<ArchiveSearchResult>(`/api/archive${suffix ? `?${suffix}` : ""}`);
  },
  searchGlobal: (q: string, limit = 18, signal?: AbortSignal) =>
    apiRequest<GlobalSearchResponse>(
      `/api/search?q=${encodeURIComponent(q)}&limit=${encodeURIComponent(String(limit))}`,
      { signal, timeoutMs: 10000 }
    ),
  getProjectChanges: (id: string, folder?: string) =>
    apiRequest<{ isGitRepo: boolean; branch: string | null; changes: GitFileChange[]; truncated?: boolean }>(
      `/api/projects/${id}/changes${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`
    ),
  getGitBranchDiff: (id: string, folder?: string, base?: string) => {
    const qs = new URLSearchParams();
    if (folder) qs.set("folder", folder);
    if (base) qs.set("base", base);
    const suffix = qs.toString();
    return apiRequest<GitBranchDiffResponse>(
      `/api/projects/${id}/git/branch-diff${suffix ? `?${suffix}` : ""}`
    );
  },
  listGeneratedFiles: (projectId: string, threadId?: string | null) =>
    apiRequest<{ files: GeneratedFileItem[] }>(
      `/api/projects/${projectId}/generated-files${
        threadId ? `?threadId=${encodeURIComponent(threadId)}` : ""
      }`
    ),
  listProjectFiles: (id: string, subPath?: string) =>
    apiRequest<{ currentPath: string; parentPath: string | null; entries: ProjectFileEntry[] }>(
      `/api/projects/${id}/files${subPath ? `?path=${encodeURIComponent(subPath)}` : ""}`
    ),
  readProjectFile: (id: string, filePath: string, folder?: string) => {
    const qs = new URLSearchParams({ path: filePath });
    if (folder) qs.set("folder", folder);
    return apiRequest<{ path: string; relativePath: string; content: string; truncated: boolean; size: number }>(
      `/api/projects/${id}/file?${qs.toString()}`
    );
  },
  searchProjectFiles: (id: string, query: string, folder?: string) => {
    const qs = new URLSearchParams({ q: query });
    if (folder) qs.set("folder", folder);
    return apiRequest<Array<{ relativePath: string; name: string; size: number; kind?: "file" | "folder" }>>(
      `/api/projects/${id}/search-files?${qs.toString()}`
    );
  },
  getProjectHandoff: (projectId: string) =>
    apiRequest<ProjectHandoffDocument>(`/api/projects/${projectId}/handoff`),
  syncProjectHandoff: (projectId: string) =>
    apiRequest<ProjectHandoffDocument>(`/api/projects/${projectId}/handoff/sync`, {
      method: "POST",
    }),
  saveProjectHandoff: (projectId: string, content: string) =>
    apiRequest<ProjectHandoffDocument>(`/api/projects/${projectId}/handoff`, {
      method: "PUT",
      body: JSON.stringify({ content }),
    }),
  summarizeProjectHandoff: (
    projectId: string,
    opts?: { providerId?: string; model?: string | null }
  ) =>
    apiRequest<ProjectHandoffDocument>(`/api/projects/${projectId}/handoff/summarize`, {
      method: "POST",
      body: JSON.stringify(opts ?? {}),
      timeoutMs: 90000,
    }),

  // Local Terminal & Playwright
  getPlaywrightStatus: (projectId: string, folder?: string) =>
    apiRequest<PlaywrightProjectStatus>(
      `/api/projects/${projectId}/playwright/status${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`
    ),
  getProjectScripts: (projectId: string, folder?: string) =>
    apiRequest<{ packageManager: "npm" | "pnpm" | "yarn" | "bun"; scripts: ProjectScriptItem[] }>(
      `/api/projects/${projectId}/terminal/scripts${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`
    ),
  listTerminalRuns: (projectId: string) =>
    apiRequest<TerminalRunSnapshot[]>(`/api/projects/${projectId}/terminal/runs`),
  clearTerminalRuns: (projectId: string) =>
    apiRequest<{ ok: boolean }>(`/api/projects/${projectId}/terminal/runs`, {
      method: "DELETE",
    }),
  runTerminalCommand: (projectId: string, command: string, cwd?: string) =>
    apiRequest<{ runId: string }>(`/api/projects/${projectId}/terminal/run`, {
      method: "POST",
      body: JSON.stringify(cwd ? { command, cwd } : { command }),
    }),
  stopTerminalRun: (runId: string) =>
    apiRequest<{ ok: boolean }>(`/api/terminal/${encodeURIComponent(runId)}/stop`, {
      method: "POST",
    }),

  // Multimodal attachments & Local Whisper voice dictation
  uploadAttachments: (files: FileList | File[]) => {
    const form = new FormData();
    Array.from(files).forEach((f) => form.append("files", f));
    return apiRequest<{ attachments: MessageAttachment[] }>("/api/attachments", {
      method: "POST",
      body: form,
      timeoutMs: 120000,
    });
  },
  attachFolders: (paths: string[], projectId?: string) =>
    apiRequest<{ attachments: MessageAttachment[] }>("/api/attachments/folders", {
      method: "POST",
      body: JSON.stringify({ paths, ...(projectId ? { projectId } : {}) }),
    }),
  deleteAttachment: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/attachments/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  getVoiceStatus: () => apiRequest<VoiceStatus>("/api/voice/status"),
  getUatStatus: (refresh = false) =>
    apiRequest<UatCapabilities>(`/api/uat/status${refresh ? "?refresh=1" : ""}`),
  composeUatVideo: (payload: {
    projectId: string;
    threadId?: string;
    messageId?: string;
    title: string;
    summary?: string;
    voice?: string;
    speechRateWpm?: number;
    videoPath?: string;
    narration?: string;
    chapters?: Array<{ title: string; narration: string; startSec?: number }>;
    steps?: Array<{ imagePath: string; title?: string; narration?: string; holdExtraSec?: number }>;
    recordedBy?: string;
  }) =>
    apiRequest<{
      ok: boolean;
      attachment: MessageAttachment;
      url: string;
      posterUrl: string | null;
      captionsUrl: string | null;
      localPath: string;
      durationSec: number;
      attachedToMessageId: string | null;
      attachedToThreadId: string | null;
    }>("/api/uat/compose", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 240000,
    }),
  renarrateUatVideo: (payload: { messageId: string; attachmentId: string; voice?: string }) =>
    apiRequest<{
      ok: boolean;
      attachment: MessageAttachment;
      voice: string | null;
      durationSec: number;
    }>("/api/uat/renarrate", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 240000,
    }),
  startBackgroundQaUat: (threadId: string, messageId: string) =>
    apiRequest<{ ok: boolean; job: QaUatJob }>(
      `/api/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/uat-qa`,
      { method: "POST" }
    ),
  cancelQaUatJob: (jobId: string) =>
    apiRequest<{ ok: boolean; job: QaUatJob }>(
      `/api/uat/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: "POST" }
    ),
  dismissQaUatJob: (idOrMessageId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/uat/jobs/${encodeURIComponent(idOrMessageId)}/dismiss`,
      { method: "POST" }
    ),
  setVoiceModel: (modelId: string, preload = true, language?: string) =>
    apiRequest<VoiceStatus>("/api/voice/model", {
      method: "POST",
      body: JSON.stringify({ modelId, preload, language }),
      timeoutMs: 120000,
    }),
  setVoiceLanguage: (language: string) =>
    apiRequest<VoiceStatus>("/api/voice/model", {
      method: "POST",
      body: JSON.stringify({ language, preload: false }),
    }),
  setUatVoice: (voice: string, preload = false) =>
    apiRequest<UatCapabilities>("/api/uat/voice", {
      method: "POST",
      body: JSON.stringify({ voice, preload }),
    }),
  previewUatVoice: async (voice: string | undefined, externalSignal?: AbortSignal, text?: string): Promise<Blob> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        throw new DOMException("Preview aborted", "AbortError");
      }
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    try {
      const res = await fetch("/api/uat/voice/preview", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice, text }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let msg = `Preview failed (${res.status})`;
        try {
          const parsed = JSON.parse(text) as { error?: string };
          if (parsed.error) msg = parsed.error;
        } catch {
          if (text) msg = text.slice(0, 180);
        }
        throw new Error(msg);
      }
      return await res.blob();
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  },
  transcribePcm16k: async (
    pcm: Float32Array,
    externalSignal?: AbortSignal,
    options?: { partial?: boolean }
  ) => {
    const controller = new AbortController();
    const timeoutMs = options?.partial ? 25000 : 180000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        throw new Error("Transcription cancelled.");
      }
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    let res: Response;
    try {
      const url = options?.partial ? "/api/voice/transcribe?partial=1" : "/api/voice/transcribe";
      res = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/octet-stream" },
        body: pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new Error(
          externalSignal?.aborted
            ? "Transcription cancelled."
            : "Transcription timed out while loading or running the local Whisper model."
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
    const rawText = await res.text();
    let data: { text?: string; durationMs?: number; modelId?: string; error?: string } = {};
    try {
      data = rawText ? (JSON.parse(rawText) as typeof data) : {};
    } catch {
      data = { error: rawText.slice(0, 200) };
    }
    if (!res.ok) {
      throw new Error(data.error || `Transcription failed (${res.status})`);
    }
    return {
      text: data.text ?? "",
      durationMs: data.durationMs ?? 0,
      modelId: data.modelId ?? "",
    };
  },

  // Experts
  listStarterExperts: () => apiRequest<StarterExpertTemplate[]>("/api/experts/starter"),
  listGlobalExperts: () => apiRequest<ExpertSummary[]>("/api/experts/global"),
  deleteGlobalExpert: (slug: string) =>
    apiRequest<{ ok: boolean }>(`/api/experts/global/${encodeURIComponent(slug)}`, {
      method: "DELETE",
    }),
  listProjectExperts: (projectId: string) =>
    apiRequest<ExpertSummary[]>(`/api/projects/${projectId}/experts`),
  previewExperts: (projectId: string, prompt: string, depth: ConsultationDepth, signal: AbortSignal) =>
    apiRequest<Array<{ slug: string; name: string; reason: string }>>(
      `/api/projects/${projectId}/experts/preview`,
      { method: "POST", body: JSON.stringify({ prompt, depth }), signal }
    ),
  searchExpertKnowledge: (projectId: string, q: string, slug?: string) => {
    const qs = new URLSearchParams({ q });
    if (slug) qs.set("slug", slug);
    return apiRequest<
      Array<{
        id: number;
        expertSlug: string;
        sourceKind: string;
        fileName: string;
        title: string;
        sourceUrl: string | null;
        body: string;
        excerpt: string;
        rank: number;
      }>
    >(`/api/projects/${projectId}/experts/search?${qs.toString()}`);
  },
  reindexProjectExperts: (projectId: string) =>
    apiRequest<{ ok: boolean; experts: ExpertSummary[] }>(
      `/api/projects/${projectId}/experts/reindex`,
      { method: "POST" }
    ),
  getProjectExpert: (projectId: string, slug: string) =>
    apiRequest<ExpertDetail>(`/api/projects/${projectId}/experts/${encodeURIComponent(slug)}`),
  saveProjectExpert: (
    projectId: string,
    payload: {
      slug?: string;
      name: string;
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
  ) =>
    apiRequest<ExpertDetail>(`/api/projects/${projectId}/experts`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  installStarterExperts: (projectId: string, slugs: string[]) =>
    apiRequest<ExpertDetail[]>(`/api/projects/${projectId}/experts/install-starters`, {
      method: "POST",
      body: JSON.stringify({ slugs }),
    }),
  upgradeStarterExperts: (projectId: string, slugs?: string[]) =>
    apiRequest<{
      upgradedCount: number;
      skipped: number;
      upgradedSlugs: string[];
      experts: ExpertSummary[];
    }>(`/api/projects/${projectId}/experts/upgrade-starters`, {
      method: "POST",
      body: JSON.stringify(slugs ? { slugs } : {}),
    }),
  importGlobalExpert: (projectId: string, slug: string) =>
    apiRequest<ExpertDetail>(`/api/projects/${projectId}/experts/import-global`, {
      method: "POST",
      body: JSON.stringify({ slug }),
    }),
  saveExpertGlobal: (projectId: string, slug: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}/save-global`,
      { method: "POST" }
    ),
  deleteProjectExpert: (projectId: string, slug: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}`,
      { method: "DELETE" }
    ),
  addReferenceUrl: (projectId: string, slug: string, url: string) =>
    apiRequest<ExpertDetail>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}/references/url`,
      {
        method: "POST",
        body: JSON.stringify({ url }),
        timeoutMs: 90000,
      }
    ),
  uploadReferences: (projectId: string, slug: string, files: FileList | File[]) => {
    const form = new FormData();
    Array.from(files).forEach((f) => form.append("files", f));
    return apiRequest<{ expert: ExpertDetail; errors: string[] }>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}/references/upload`,
      {
        method: "POST",
        body: form,
        timeoutMs: 120000,
      }
    );
  },
  readReference: (projectId: string, slug: string, fileName: string) =>
    apiRequest<{
      meta: { title: string; sourceUrl: string | null; fetchedAt: string | null; sourceType: string };
      body: string;
    }>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}/references/${encodeURIComponent(fileName)}`
    ),
  deleteReference: (projectId: string, slug: string, fileName: string) =>
    apiRequest<ExpertDetail>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}/references/${encodeURIComponent(fileName)}`,
      { method: "DELETE" }
    ),
  refreshExpertWebDocs: (projectId: string, slug: string) =>
    apiRequest<{ expert: ExpertDetail; refreshed: number; failed: string[] }>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}/references/refresh`,
      { method: "POST", timeoutMs: 180000 }
    ),
  appendExpertMemory: (projectId: string, slug: string, note: string) =>
    apiRequest<ExpertDetail>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}/memory`,
      {
        method: "POST",
        body: JSON.stringify({ note }),
      }
    ),
  clearExpertMemory: (projectId: string, slug: string) =>
    apiRequest<ExpertDetail>(
      `/api/projects/${projectId}/experts/${encodeURIComponent(slug)}/memory/clear`,
      { method: "POST" }
    ),
  buildWebExpert: (
    projectId: string,
    payload: {
      field: string;
      name?: string;
      category?: ExpertCategory;
      seedUrls?: string[];
      notes?: string;
      fetchWebDocs?: boolean;
    }
  ) =>
    apiRequest<ExpertDetail>(`/api/projects/${projectId}/experts/build`, {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 300000,
    }),

  // Threads & Messages
  listSidebarThreads: () => apiRequest<SidebarThread[]>("/api/sidebar/threads"),
  listThreads: (projectId: string) =>
    apiRequest<Thread[]>(`/api/projects/${projectId}/threads`),
  listProjectQaJobs: (projectId: string) =>
    apiRequest<{ jobs: QaUatJob[] }>(`/api/projects/${projectId}/qa-jobs`),
  spawnSubagent: (
    projectId: string,
    payload: {
      prompt: string;
      role?: string;
      title?: string;
      expertSlug?: string;
      parentThreadId?: string | null;
      providerId?: string;
      model?: string | null;
      thoughtLevel?: string | null;
      mode?: string;
      useWorktree?: boolean;
      attachments?: MessageAttachment[];
    }
  ) =>
    apiRequest<{ thread: Thread; userMessage: Message; assistantMessage: Message }>(
      `/api/projects/${projectId}/subagents`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  createThread: (
    projectId: string,
    payload?: {
      clientTurnId?: string;
      title?: string;
      providerId?: string;
      model?: string | null;
      thoughtLevel?: string | null;
      mode?: string;
      consultationDepth?: ConsultationDepth;
      expertsOnly?: boolean;
      useWorktree?: boolean;
      worktreeBranch?: string;
      pinned?: boolean;
      handoverFrom?: { model: string | null; providerId: string } | null;
    }
  ) =>
    apiRequest<Thread>(`/api/projects/${projectId}/threads`, {
      method: "POST",
      retryTurn: Boolean(payload?.clientTurnId),
      body: JSON.stringify(payload ?? {}),
    }),
  getContextSettings: () => apiRequest<ContextCompactionSettings>("/api/settings/context"),
  updateContextSettings: (patch: Partial<ContextCompactionSettings>) =>
    apiRequest<ContextCompactionSettings>("/api/settings/context", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  getAppSettings: () => apiRequest<AppPreferences>("/api/settings/app"),
  updateAppSettings: (patch: Partial<AppPreferences>) =>
    apiRequest<AppPreferences>("/api/settings/app", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  findTranscript: (threadId: string, query: string, index: number, signal: AbortSignal, around?: string) => {
    const params = new URLSearchParams({ find: query, index: String(index) });
    if (around) params.set("around", around);
    return apiRequest<import("../../shared/transcriptSearch").TranscriptWindow>(
      `/api/threads/${encodeURIComponent(threadId)}/messages?${params}`, { signal }
    );
  },
  getThread: (threadId: string, opts?: { preserveUnread?: boolean; pageSize?: number; before?: string }) => {
    const params = new URLSearchParams();
    if (opts?.preserveUnread) params.set("preserveUnread", "1");
    if (opts?.pageSize) params.set("pageSize", String(opts.pageSize));
    if (opts?.before) params.set("before", opts.before);
    return apiRequest<{
      thread: Thread;
      messages: Message[];
      pendingPermissions: PendingPermission[];
      queuedCommands?: QueuedCommand[];
      livePhase?: string | null;
      livePlan?: LiveTurnPlan | null;
      qaUatJobs?: QaUatJob[];
    }>(`/api/threads/${threadId}${params.size ? `?${params}` : ""}`);
  },
  updateThreadPlan: (
    threadId: string,
    payload: {
      action: "focus" | "skip" | "toggle" | "add";
      stepId?: string;
      title?: string;
      steer?: boolean;
    }
  ) =>
    apiRequest<{ plan: LiveTurnPlan; steered: boolean }>(
      `/api/threads/${threadId}/plan`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),
  updateThread: (threadId: string, patch: Partial<Thread>) =>
    apiRequest<Thread>(`/api/threads/${threadId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteThread: (threadId: string) =>
    apiRequest<{ ok: boolean; archived?: boolean; thread?: Thread }>(`/api/threads/${threadId}`, {
      method: "DELETE",
    }),
  purgeThread: (threadId: string) =>
    apiRequest<{ ok: boolean; deleted: boolean }>(`/api/threads/${threadId}?permanent=1`, {
      method: "DELETE",
    }),
  archiveThread: (threadId: string) =>
    apiRequest<{ ok: boolean; archived: boolean; thread: Thread }>(
      `/api/threads/${threadId}/archive`,
      { method: "POST" }
    ),
  restoreThread: (threadId: string) =>
    apiRequest<{ ok: boolean; thread: Thread; restoredProject: Project | null }>(
      `/api/threads/${threadId}/restore`,
      { method: "POST" }
    ),
  sendMessage: (
    threadId: string,
    payload: {
      clientTurnId?: string;
      content: string;
      attachments?: MessageAttachment[];
      providerId?: string;
      model?: string | null;
      thoughtLevel?: string | null;
      mode?: string;
      consultationDepth?: ConsultationDepth;
      expertsOnly?: boolean;
      allowLoop?: boolean;
      immediate?: boolean;
    }
  ) =>
    apiRequest<{
      thread: Thread;
      userMessage?: Message;
      assistantMessage?: Message;
      steered?: boolean;
      queued?: boolean;
      queuedCommand?: QueuedCommand;
      queue?: QueuedCommand[];
    }>(`/api/threads/${threadId}/messages`, {
      method: "POST",
      retryTurn: Boolean(payload?.clientTurnId),
      body: JSON.stringify(payload),
    }),
  updateQueuedCommand: (
    threadId: string,
    itemId: string,
    payload: { content?: string; attachments?: MessageAttachment[] }
  ) =>
    apiRequest<{ item: QueuedCommand; queue: QueuedCommand[] }>(
      `/api/threads/${encodeURIComponent(threadId)}/queue/${encodeURIComponent(itemId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),
  deleteQueuedCommand: (threadId: string, itemId: string) =>
    apiRequest<{ ok: boolean; queue: QueuedCommand[] }>(
      `/api/threads/${encodeURIComponent(threadId)}/queue/${encodeURIComponent(itemId)}`,
      {
        method: "DELETE",
      }
    ),
  sendQueuedCommandNow: (threadId: string, itemId: string) =>
    apiRequest<{
      ok: boolean;
      mode: "steered" | "started";
      thread: Thread;
      userMessage?: Message;
      assistantMessage?: Message;
      queue: QueuedCommand[];
    }>(
      `/api/threads/${encodeURIComponent(threadId)}/queue/${encodeURIComponent(itemId)}/send-now`,
      {
        method: "POST",
      }
    ),
  retryThread: (threadId: string) =>
    apiRequest<{ thread: Thread; assistantMessage: Message; messages: Message[] }>(
      `/api/threads/${threadId}/retry`,
      {
        method: "POST",
      }
    ),
  rewindThread: (
    threadId: string,
    payload: {
      messageId: string;
      mode: "composer" | "edit" | "files_only";
      newContent?: string;
      restoreFiles?: boolean;
      selection?: RestoreSelection;
    }
  ) =>
    apiRequest<{
      thread: Thread;
      messages: Message[];
      filesRestored?: boolean;
      safetyCheckpoint?: string | null;
      restoredContent?: string;
      restoredAttachments?: MessageAttachment[];
    }>(`/api/threads/${threadId}/rewind`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  restoreHistory: (threadId: string) =>
    apiRequest<RestoreHistoryEntry[]>(`/api/threads/${encodeURIComponent(threadId)}/restore-history`),
  previewRestore: (threadId: string, payload: { messageId?: string; checkpointRef?: string }) =>
    apiRequest<RestorePreview>(`/api/threads/${encodeURIComponent(threadId)}/restore-preview`, {
      method: "POST", body: JSON.stringify(payload),
    }),
  recoverWorktree: (threadId: string, action: "locate" | "recreate" | "detach", folder?: string) =>
    apiRequest<{ thread: Thread }>(`/api/threads/${encodeURIComponent(threadId)}/worktree/recover`, {
      method: "POST", body: JSON.stringify({ action, folder }),
    }),
  restoreGitCheckpointDirect: (threadId: string, checkpointRef: string, selection: RestoreSelection) =>
    apiRequest<{ ok: boolean; safetyCheckpoint?: string | null }>(
      `/api/threads/${encodeURIComponent(threadId)}/restore-checkpoint`,
      {
        method: "POST",
        body: JSON.stringify({ checkpointRef, selection }),
      }
    ),
  compactThread: (threadId: string, focus?: string) =>
    apiRequest<{ thread: Thread; messages: Message[]; compactedCount: number }>(
      `/api/threads/${encodeURIComponent(threadId)}/compact`,
      {
        method: "POST",
        body: JSON.stringify(focus ? { focus } : {}),
        timeoutMs: 60000,
      }
    ),
  attachThreadWorktree: (threadId: string, branch?: string) =>
    apiRequest<{ thread: Thread }>(`/api/threads/${encodeURIComponent(threadId)}/worktree`, {
      method: "POST",
      body: JSON.stringify(branch ? { branch } : {}),
    }),
  mergeThreadWorktree: (threadId: string, removeAfterMerge = false) =>
    apiRequest<{
      ok: boolean;
      targetBranch: string;
      summary: string;
      thread: Thread;
    }>(`/api/threads/${encodeURIComponent(threadId)}/worktree/merge`, {
      method: "POST",
      body: JSON.stringify({ removeAfterMerge }),
    }),
  removeThreadWorktree: (
    threadId: string,
    deleteBranch = false,
    force = false,
    forceBranch = false
  ) => {
    const qs = new URLSearchParams();
    if (deleteBranch) qs.set("deleteBranch", "1");
    if (force) qs.set("force", "1");
    if (forceBranch) qs.set("forceBranch", "1");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<{
      ok: boolean;
      thread: Thread;
      branchDeleted?: boolean;
      branchDeleteError?: string | null;
    }>(
      `/api/threads/${encodeURIComponent(threadId)}/worktree${suffix}`,
      { method: "DELETE" }
    );
  },
  forkThread: (
    threadId: string,
    messageId?: string,
    options?: { useWorktree?: boolean; worktreeBranch?: string }
  ) =>
    apiRequest<{ thread: Thread; messages: Message[] }>(`/api/threads/${threadId}/fork`, {
      method: "POST",
      body: JSON.stringify({
        ...(messageId ? { messageId } : {}),
        ...(options?.useWorktree ? { useWorktree: true } : {}),
        ...(options?.worktreeBranch ? { worktreeBranch: options.worktreeBranch } : {}),
      }),
    }),
  stopLoop: (threadId: string, loopId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/threads/${encodeURIComponent(threadId)}/loops/${encodeURIComponent(loopId)}/stop`,
      { method: "POST", timeoutMs: 10000 }
    ),
  stopThread: (threadId: string) =>
    apiRequest<{ ok: boolean }>(`/api/threads/${threadId}/stop`, { method: "POST" }),
  respondPermission: (threadId: string, requestId: string, optionId: string | null) =>
    apiRequest<{ ok: boolean }>(
      `/api/threads/${encodeURIComponent(threadId)}/permissions/${encodeURIComponent(requestId)}`,
      {
        method: "POST",
        body: JSON.stringify({ optionId }),
      }
    ),

  // Team Forum
  listForumTopics: (projectId: string) =>
    apiRequest<ForumTopic[]>(`/api/projects/${projectId}/forum/topics`),
  createForumTopic: (
    projectId: string,
    payload: {
      title?: string;
      prompt: string;
      depth?: ForumDiscussionDepth;
      participantSlugs?: string[];
      sourceThreadId?: string | null;
    }
  ) =>
    apiRequest<{ topic: ForumTopic; posts: ForumPost[] }>(
      `/api/projects/${projectId}/forum/topics`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  getForumTopic: (topicId: string) =>
    apiRequest<{
      topic: ForumTopic;
      posts: ForumPost[];
      isRunning: boolean;
      livePhase: string | null;
    }>(`/api/forum/topics/${topicId}`),
  updateForumTopic: (
    topicId: string,
    patch: Partial<{ title: string; pinned: boolean; status: ForumTopicStatus }>
  ) =>
    apiRequest<ForumTopic>(`/api/forum/topics/${topicId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteForumTopic: (topicId: string) =>
    apiRequest<{ ok: boolean }>(`/api/forum/topics/${topicId}`, { method: "DELETE" }),
  postForumReply: (topicId: string, content: string) =>
    apiRequest<{ topic: ForumTopic; userPost: ForumPost }>(
      `/api/forum/topics/${topicId}/posts`,
      {
        method: "POST",
        body: JSON.stringify({ content }),
      }
    ),
  continueForumTopic: (topicId: string) =>
    apiRequest<{ topic: ForumTopic }>(`/api/forum/topics/${topicId}/continue`, {
      method: "POST",
    }),
  stopForumTopic: (topicId: string) =>
    apiRequest<{ ok: boolean }>(`/api/forum/topics/${topicId}/stop`, {
      method: "POST",
    }),
  saveForumConsensusToMemory: (topicId: string) =>
    apiRequest<{ savedExperts: string[] }>(`/api/forum/topics/${topicId}/save-memory`, {
      method: "POST",
    }),

  // Usage Analytics & Stats
  getAnalytics: (params?: {
    range?: AnalyticsRange;
    projectId?: string | null;
    includeArchived?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params?.range) qs.set("range", params.range);
    if (params?.projectId) qs.set("projectId", params.projectId);
    if (params?.includeArchived) qs.set("includeArchived", "1");
    qs.set("tzOffsetMin", String(new Date().getTimezoneOffset()));
    return apiRequest<UsageAnalyticsResponse>(`/api/analytics?${qs.toString()}`);
  },

  // Actionable Git Workbench & Project File Explorer
  stageGitFiles: (projectId: string, opts?: { folder?: string; paths?: string[] }) =>
    apiRequest<{ isGitRepo: boolean; branch: string | null; changes: GitFileChange[] }>(
      `/api/projects/${projectId}/git/stage`,
      { method: "POST", body: JSON.stringify(opts ?? {}) }
    ),
  unstageGitFiles: (projectId: string, opts?: { folder?: string; paths?: string[] }) =>
    apiRequest<{ isGitRepo: boolean; branch: string | null; changes: GitFileChange[] }>(
      `/api/projects/${projectId}/git/unstage`,
      { method: "POST", body: JSON.stringify(opts ?? {}) }
    ),
  discardGitFile: (
    projectId: string,
    opts: { folder?: string; path: string; untracked?: boolean; oldPath?: string }
  ) =>
    apiRequest<{ isGitRepo: boolean; branch: string | null; changes: GitFileChange[] }>(
      `/api/projects/${projectId}/git/discard`,
      { method: "POST", body: JSON.stringify(opts) }
    ),
  initGitRepo: (projectId: string, folder?: string) =>
    apiRequest<{
      ok: boolean;
      project: Project;
      isGitRepo: boolean;
      branch: string | null;
      changes: GitFileChange[];
    }>(`/api/projects/${projectId}/git/init`, {
      method: "POST",
      body: JSON.stringify(folder ? { folder } : {}),
    }),
  commitGitChanges: (projectId: string, opts: { folder?: string; message: string }) =>
    apiRequest<{
      ok: boolean;
      hash: string;
      summary: string;
      isGitRepo: boolean;
      branch: string | null;
      changes: GitFileChange[];
    }>(`/api/projects/${projectId}/git/commit`, { method: "POST", body: JSON.stringify(opts) }),
  generateGitCommitMessage: (projectId: string, folder?: string) =>
    apiRequest<{ message: string; stagedOnly: boolean }>(
      `/api/projects/${projectId}/git/generate-commit-message`,
      { method: "POST", body: JSON.stringify(folder ? { folder } : {}) }
    ),
  getProjectRules: (projectId: string, fileName?: string) =>
    apiRequest<ProjectRulesDocument>(
      `/api/projects/${projectId}/rules${fileName ? `?fileName=${encodeURIComponent(fileName)}` : ""}`
    ),
  saveProjectRules: (
    projectId: string,
    payload: { target: "project" | "global"; fileName?: string; content: string }
  ) =>
    apiRequest<ProjectRulesDocument>(`/api/projects/${projectId}/rules`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  initProjectRules: (projectId: string) =>
    apiRequest<ProjectRulesDocument>(`/api/projects/${projectId}/rules/init`, {
      method: "POST",
      timeoutMs: 90000,
    }),
  listCustomCommands: (projectId: string) =>
    apiRequest<{ commands: CustomSlashCommand[] }>(`/api/projects/${projectId}/commands`),
  listOpenInTargets: () => apiRequest<{ targets: OpenInAppTarget[] }>("/api/open-in/targets"),
  openProjectInApp: (projectId: string, appId: string, folder?: string, threadId?: string) =>
    apiRequest<{ ok: boolean }>(`/api/projects/${projectId}/open-in`, {
      method: "POST",
      body: JSON.stringify({
        appId,
        ...(folder ? { folder } : {}),
        ...(threadId ? { threadId } : {}),
      }),
    }),
  listRunningServers: (projectId: string, threadId?: string | null) => {
    const q = threadId ? `?threadId=${encodeURIComponent(threadId)}` : "";
    return apiRequest<{ servers: RunningServerItem[] }>(
      `/api/projects/${projectId}/running-servers${q}`
    );
  },
  stopRunningServer: (
    projectId: string,
    payload: { pid: number; terminalRunId?: string | null; threadId?: string | null }
  ) =>
    apiRequest<{ stopped: boolean; servers: RunningServerItem[] }>(
      `/api/projects/${projectId}/running-servers/stop`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  openRunningServerInChrome: (projectId: string, url: string) =>
    apiRequest<{ ok: boolean; browser: string }>(
      `/api/projects/${projectId}/running-servers/open`,
      {
        method: "POST",
        body: JSON.stringify({ url }),
      }
    ),
  listGitBranches: (projectId: string, folder?: string) => {
    const qs = folder ? `?folder=${encodeURIComponent(folder)}` : "";
    return apiRequest<{ current: string | null; branches: string[] }>(
      `/api/projects/${projectId}/git/branches${qs}`
    );
  },
  checkoutGitBranch: (
    projectId: string,
    opts: { folder?: string; branch: string; create?: boolean }
  ) =>
    apiRequest<{ ok: boolean; isGitRepo: boolean; branch: string | null; changes: GitFileChange[] }>(
      `/api/projects/${projectId}/git/checkout`,
      { method: "POST", body: JSON.stringify(opts) }
    ),
  browseProjectFolder: (projectId: string, opts?: { folder?: string; dir?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.folder) qs.set("folder", opts.folder);
    if (opts?.dir) qs.set("dir", opts.dir);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<{
      rootPath: string;
      relativePath: string;
      parentRelativePath: string | null;
      entries: Array<{ name: string; relativePath: string; isDirectory: boolean; size: number }>;
    }>(`/api/projects/${projectId}/browse${suffix}`);
  },

  // Background Tasks & Scheduled Automations
  listAutomations: (projectId?: string, limit = 80) => {
    const qs = new URLSearchParams();
    if (projectId) qs.set("projectId", projectId);
    qs.set("limit", String(limit));
    return apiRequest<AutomationsSnapshot>(`/api/automations?${qs.toString()}`);
  },
  previewAutomationSchedule: (payload: {
    scheduleType: AutomationScheduleType;
    intervalMinutes?: number | null;
    timeOfDay?: string | null;
    daysOfWeek?: number[];
    cronExpression?: string | null;
    runAt?: string | null;
  }) =>
    apiRequest<AutomationSchedulePreview>("/api/automations/preview-schedule", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createAutomation: (payload: {
    projectId: string;
    name: string;
    description?: string;
    kind: AutomationTaskKind;
    prompt?: string;
    command?: string;
    scheduleType: AutomationScheduleType;
    intervalMinutes?: number | null;
    timeOfDay?: string | null;
    daysOfWeek?: number[];
    cronExpression?: string | null;
    runAt?: string | null;
    providerId?: string;
    model?: string | null;
    thoughtLevel?: string | null;
    mode?: string;
    consultationDepth?: ConsultationDepth;
    threadMode?: AutomationThreadMode;
    enabled?: boolean;
    notifyOnComplete?: boolean;
    skipIfRunning?: boolean;
  }) =>
    apiRequest<AutomationTask>("/api/automations", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateAutomation: (
    taskId: string,
    patch: Partial<{
      projectId: string;
      name: string;
      description: string;
      kind: AutomationTaskKind;
      prompt: string;
      command: string;
      scheduleType: AutomationScheduleType;
      intervalMinutes: number | null;
      timeOfDay: string | null;
      daysOfWeek: number[];
      cronExpression: string | null;
      runAt: string | null;
      providerId: string;
      model: string | null;
      thoughtLevel: string | null;
      mode: string;
      consultationDepth: ConsultationDepth;
      threadMode: AutomationThreadMode;
      enabled: boolean;
      notifyOnComplete: boolean;
      skipIfRunning: boolean;
    }>
  ) =>
    apiRequest<AutomationTask>(`/api/automations/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteAutomation: (taskId: string) =>
    apiRequest<{ ok: boolean }>(`/api/automations/${encodeURIComponent(taskId)}`, {
      method: "DELETE",
    }),
  runAutomationNow: (taskId: string) =>
    apiRequest<AutomationRun>(`/api/automations/${encodeURIComponent(taskId)}/run`, {
      method: "POST",
    }),
  launchBackgroundTask: (payload: {
    projectId: string;
    name?: string;
    kind: AutomationTaskKind;
    prompt?: string;
    command?: string;
    providerId?: string;
    model?: string | null;
    thoughtLevel?: string | null;
    mode?: string;
    consultationDepth?: ConsultationDepth;
  }) =>
    apiRequest<AutomationRun>("/api/automations/background", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  stopAutomationRun: (runId: string) =>
    apiRequest<{ ok: boolean }>(`/api/automations/runs/${encodeURIComponent(runId)}/stop`, {
      method: "POST",
    }),
  rerunAutomationRun: (runId: string) =>
    apiRequest<AutomationRun>(`/api/automations/runs/${encodeURIComponent(runId)}/rerun`, {
      method: "POST",
    }),
  deleteAutomationRun: (runId: string) =>
    apiRequest<{ ok: boolean }>(`/api/automations/runs/${encodeURIComponent(runId)}`, {
      method: "DELETE",
    }),

  // MCP Servers
  listMcpServers: (opts?: { projectId?: string; refresh?: boolean }) => {
    const qs = new URLSearchParams();
    if (opts?.projectId) qs.set("projectId", opts.projectId);
    if (opts?.refresh) qs.set("refresh", "1");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<McpOverviewResponse>(`/api/mcp${suffix}`);
  },
  saveMcpServer: (payload: McpServerInput) =>
    apiRequest<McpServerRecord>("/api/mcp", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateMcpServer: (id: string, patch: Partial<McpServerInput>) =>
    apiRequest<McpServerRecord>(`/api/mcp/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  importMcpServers: (payload: { text: string; scope?: McpScope; projectId?: string | null }) =>
    apiRequest<{ servers: McpServerRecord[] }>("/api/mcp/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteMcpServer: (idOrName: string, projectId?: string | null) => {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    return apiRequest<{ ok: boolean }>(`/api/mcp/${encodeURIComponent(idOrName)}${qs}`, {
      method: "DELETE",
    });
  },
  testMcpServer: (id: string) =>
    apiRequest<{ ok: boolean; latencyMs: number; detail: string }>(
      `/api/mcp/${encodeURIComponent(id)}/test`,
      { method: "POST" }
    ),
};

export interface WsConnectionHandle {
  close: () => void;
  reconnectNow: () => void;
}

export function connectWs(
  onEvent: (event: ServerWsEvent) => void,
  onConnectionChange?: (state: "connected" | "reconnecting", isReconnect: boolean) => void
): WsConnectionHandle {
  let closed = false;
  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;
  let hasConnectedOnce = false;
  let hadDisconnect = false;
  let retryAttempt = 0;

  const clearPongTimer = () => {
    if (pongTimer) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
  };

  const connect = () => {
    if (closed) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    clearPongTimer();
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    socket = ws;

    ws.onopen = () => {
      if (socket !== ws) return;
      const isReconnect = hasConnectedOnce || hadDisconnect;
      hasConnectedOnce = true;
      retryAttempt = 0;
      onConnectionChange?.("connected", isReconnect);
    };

    ws.onmessage = (ev) => {
      if (socket !== ws) return;
      clearPongTimer();
      try {
        const parsed = JSON.parse(String(ev.data)) as ServerWsEvent | { type: "pong" };
        if (parsed && (parsed as { type?: string }).type === "pong") {
          return;
        }
        onEvent(parsed as ServerWsEvent);
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      if (closed || socket !== ws) return;
      clearPongTimer();
      socket = null;
      hadDisconnect = true;
      onConnectionChange?.("reconnecting", hasConnectedOnce);
      const delay = Math.min(10000, 1000 * Math.pow(1.5, Math.min(retryAttempt, 6)));
      retryAttempt++;
      retryTimer = setTimeout(connect, delay);
    };
  };

  const reconnectNow = () => {
    if (closed) return;
    retryAttempt = 0;
    clearPongTimer();
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (socket) {
      const old = socket;
      socket = null;
      try {
        old.close();
      } catch {
        // ignore
      }
    }
    connect();
  };

  const handleOnlineOrVisible = () => {
    if (closed) return;
    if (document.visibilityState === "hidden") return;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      reconnectNow();
      return;
    }
    // Active ping probe catches stale TCP sockets after laptop sleep/wake
    try {
      clearPongTimer();
      socket.send(JSON.stringify({ type: "ping" }));
      pongTimer = setTimeout(() => {
        pongTimer = null;
        if (!closed) reconnectNow();
      }, 2500);
    } catch {
      reconnectNow();
    }
  };

  window.addEventListener("online", handleOnlineOrVisible);
  document.addEventListener("visibilitychange", handleOnlineOrVisible);
  connect();

  return {
    reconnectNow,
    close: () => {
      closed = true;
      window.removeEventListener("online", handleOnlineOrVisible);
      document.removeEventListener("visibilitychange", handleOnlineOrVisible);
      if (retryTimer) clearTimeout(retryTimer);
      clearPongTimer();
      socket?.close();
      socket = null;
    },
  };
}
