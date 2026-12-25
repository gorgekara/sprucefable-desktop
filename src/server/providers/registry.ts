import type { ProviderStatus } from "../../shared/types.js";
import type { HarnessDb } from "../db.js";
import type { AgentProvider } from "./types.js";

function sanitizeModelForProvider(
  provider: AgentProvider,
  requestedModel?: string | null
): string | undefined {
  const clean = requestedModel?.trim();
  if (!clean) return undefined;
  const cached = provider.getCachedStatus();
  if (cached && cached.models.length > 0) {
    if (cached.models.some((m) => m.value === clean)) {
      return clean;
    }
    return undefined;
  }
  const lower = clean.toLowerCase();
  if (provider.id === "codex" && /gemini|claude|hydrogen|neon|carbon|helium|orchestrator/.test(lower)) {
    return undefined;
  }
  if (provider.id === "antigravity" && /^(?:gpt-|o[134]\b|codex)/.test(lower)) {
    return undefined;
  }
  return clean;
}

// Apply the current project setting at dispatch, including task helpers and
// queued jobs that may have been prepared before the user changed the setting.
function withProjectPolicy(db: HarnessDb, provider: AgentProvider): AgentProvider {
  const check = (id?: string) => {
    if (!id) return; // Non-project tools, e.g. Spruce.
    const project = db.getProject(id);
    if (!project || project.archivedAt ||
        (project.allowedProviderIds && !project.allowedProviderIds.includes(provider.id))) {
      throw new Error(`${provider.name} is unavailable for this project. Check Settings → Providers.`);
    }
  };
  return {
    id: provider.id, name: provider.name,
    getCachedStatus: () => provider.getCachedStatus(),
    getStatus: opts => provider.getStatus(opts),
    setBinaryPath: path => provider.setBinaryPath(path),
    startBrowserLogin: callback => provider.startBrowserLogin(callback),
    startManualLogin: () => provider.startManualLogin(),
    submitManualLoginCode: code => provider.submitManualLoginCode(code),
    logout: () => provider.logout(),
    reconnect: () => provider.reconnect(),
    shutdown: () => provider.shutdown(),
    cancelTurn: id => provider.cancelTurn(id),
    async steerTurn(id, prompt, blocks) {
      const thread = db.getThread(id);
      if (!thread) return false;
      check(thread.projectId);
      return provider.steerTurn(id, prompt, blocks);
    },
    async runTurn(input, callbacks) {
      check(input.projectId ?? db.getThread(input.threadId)?.projectId);
      return provider.runTurn(input, callbacks);
    },
    async runStructuredPrompt<T>(options: Parameters<AgentProvider["runStructuredPrompt"]>[0]) {
      check(options.projectId);
      return provider.runStructuredPrompt<T>(options);
    },
    async runHeadlessPrompt(options) {
      check(options.projectId);
      return provider.runHeadlessPrompt(options);
    },
  };
}

export class ProviderRegistry {
  private readonly providers = new Map<string, AgentProvider>();
  private defaultProviderId: string;

  constructor(
    private readonly db: HarnessDb,
    providers: AgentProvider[],
    fallbackDefaultId = "antigravity"
  ) {
    for (const p of providers) {
      this.providers.set(p.id, withProjectPolicy(db, p));
    }
    const saved = db.getSetting("active_provider_id");
    this.defaultProviderId =
      saved && this.providers.has(saved)
        ? saved
        : this.providers.has(fallbackDefaultId)
          ? fallbackDefaultId
          : providers[0]?.id ?? "antigravity";
  }

  public listAll(): AgentProvider[] {
    return Array.from(this.providers.values());
  }

  public getDefaultId(): string {
    return this.defaultProviderId;
  }

  public setDefaultId(providerId: string): string {
    if (!this.providers.has(providerId)) {
      throw new Error(`Unknown provider: ${providerId}`);
    }
    this.defaultProviderId = providerId;
    this.db.setSetting("active_provider_id", providerId);
    return providerId;
  }

  public get(providerId?: string | null): AgentProvider {
    if (providerId) {
      const selected = this.providers.get(providerId);
      if (!selected) throw new Error("Selected provider is unavailable.");
      return selected;
    }
    return this.providers.get(this.defaultProviderId) ?? this.listAll()[0]!;
  }

  public has(providerId: string): boolean {
    return this.providers.has(providerId);
  }

  public async getAllStatuses(options?: { forceRefresh?: boolean }): Promise<ProviderStatus[]> {
    return Promise.all(this.listAll().map((p) => p.getStatus(options)));
  }

  public async pickAuthenticatedProvider(preferredId?: string | null): Promise<AgentProvider> {
    if (preferredId && !this.has(preferredId)) throw new Error("Selected provider is unavailable.");
    const primary = this.get(preferredId);
    const status = primary.getCachedStatus() ?? await primary.getStatus();
    if (!status.authenticated || !status.acpConnected) {
      throw new Error(`Sign in to ${primary.name} before continuing.`);
    }
    return primary;
  }

  public getBinarySettingKey(providerId: string): string {
    return providerId === "codex" ? "codex_binary_path" : "antigravity_binary_path";
  }

  public asActiveProxy(): AgentProvider {
    const registry = this;
    return {
      get id() {
        return registry.get().id;
      },
      get name() {
        return registry.get().name;
      },
      getCachedStatus: () => registry.get().getCachedStatus(),
      getStatus: (opts) => registry.get().getStatus(opts),
      setBinaryPath: (p) => registry.get().setBinaryPath(p),
      startBrowserLogin: (cb) => registry.get().startBrowserLogin(cb),
      startManualLogin: () => registry.get().startManualLogin(),
      submitManualLoginCode: (code) => registry.get().submitManualLoginCode(code),
      logout: () => registry.get().logout(),
      reconnect: () => registry.get().reconnect(),
      runTurn: async (input, cbs) => {
        const p = await registry.pickAuthenticatedProvider();
        input.signal?.throwIfAborted();
        return p.runTurn(input, cbs);
      },
      steerTurn: async (threadId, prompt, blocks) => {
        return registry.get().steerTurn(threadId, prompt, blocks);
      },
      cancelTurn: async (threadId) => {
        await Promise.all(registry.listAll().map((p) => p.cancelTurn(threadId)));
      },
      runStructuredPrompt: async <T,>(options: Parameters<AgentProvider["runStructuredPrompt"]>[0]) => {
        const p = await registry.pickAuthenticatedProvider();
        options.signal?.throwIfAborted();
        const safeModel = sanitizeModelForProvider(p, options.model);
        return p.runStructuredPrompt<T>({ ...options, model: safeModel });
      },
      runHeadlessPrompt: async (options) => {
        const p = await registry.pickAuthenticatedProvider();
        options.signal?.throwIfAborted();
        const safeModel = sanitizeModelForProvider(p, options.model);
        return p.runHeadlessPrompt({ ...options, model: safeModel });
      },
      shutdown: () => registry.shutdown(),
    };
  }

  public shutdown(): void {
    for (const p of this.providers.values()) {
      p.shutdown();
    }
  }
}
