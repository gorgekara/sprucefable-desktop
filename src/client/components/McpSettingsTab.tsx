import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import type {
  DetectedCliMcpServer,
  McpScope,
  McpServerRecord,
  McpTransport,
  Project,
} from "@shared/types";
import { api } from "../lib/api";
import { ToggleSwitch } from "./ToggleSwitch";

interface McpSettingsTabProps {
  activeProject: Project | null;
  refreshSignal?: number;
  onRequestConfirm?: (req: {
    title: string;
    body: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  }) => void;
}

interface KeyValueRow {
  key: string;
  value: string;
  isExistingSecret?: boolean;
}

interface McpPreset {
  id: string;
  name: string;
  label: string;
  description: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  envHints?: string[];
  headerHints?: string[];
}

const MCP_PRESETS: McpPreset[] = [
  {
    id: "context7",
    name: "context7",
    label: "Context7 Docs",
    description: "Up-to-date library and framework documentation",
    transport: "http",
    url: "https://mcp.context7.com/mcp",
  },
  {
    id: "github",
    name: "github",
    label: "GitHub",
    description: "Repos, issues, pull requests, and code search",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    envHints: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
  },
  {
    id: "filesystem",
    name: "filesystem",
    label: "Filesystem",
    description: "Read and search local directories via MCP",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
  },
  {
    id: "playwright",
    name: "playwright",
    label: "Playwright",
    description: "Browser automation and visual DOM inspection",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@playwright/mcp@latest"],
  },
  {
    id: "linear",
    name: "linear",
    label: "Linear",
    description: "Issues, projects, cycles, and team specs",
    transport: "http",
    url: "https://mcp.linear.app/mcp",
  },
  {
    id: "stripe",
    name: "stripe",
    label: "Stripe",
    description: "Customers, invoices, subscriptions, and docs",
    transport: "http",
    url: "https://mcp.stripe.com",
    headerHints: ["Authorization"],
  },
  {
    id: "postgres",
    name: "postgres",
    label: "PostgreSQL",
    description: "Inspect schemas and run read-only SQL queries",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-postgres", "postgresql://localhost/mydb"],
  },
  {
    id: "memory",
    name: "memory",
    label: "Memory Graph",
    description: "Persistent knowledge graph memory across sessions",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
  },
];

function splitArgsString(raw: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export const McpSettingsTab: React.FC<McpSettingsTabProps> = ({
  activeProject,
  refreshSignal = 0,
  onRequestConfirm,
}) => {
  const [servers, setServers] = useState<McpServerRecord[]>([]);
  const [detected, setDetected] = useState<DetectedCliMcpServer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerTab, setComposerTab] = useState<"form" | "import">("form");
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form fields
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<McpTransport>("stdio");
  const [scope, setScope] = useState<McpScope>("global");
  const [command, setCommand] = useState("npx");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");
  const [kvRows, setKvRows] = useState<KeyValueRow[]>([]);
  const [importText, setImportText] = useState("");
  const [saving, setSaving] = useState(false);

  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; latencyMs: number; detail: string }>
  >({});
  const [showPresets, setShowPresets] = useState(false);
  const [showDetected, setShowDetected] = useState(false);

  const loadServers = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await api.listMcpServers({
          projectId: activeProject?.id,
          refresh: forceRefresh,
        });
        setServers(res.servers);
        setDetected(res.detectedCliServers);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load MCP servers.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeProject?.id]
  );

  useEffect(() => {
    void loadServers(false);
  }, [loadServers, refreshSignal]);

  const managedNames = useMemo(
    () => new Set(servers.map((s) => s.name.toLowerCase())),
    [servers]
  );

  const externalDetected = useMemo(
    () => detected.filter((d) => !managedNames.has(d.name.toLowerCase())),
    [detected, managedNames]
  );

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setTransport("stdio");
    setScope("global");
    setCommand("npx");
    setArgsText("");
    setUrl("");
    setKvRows([]);
    setImportText("");
    setError(null);
  };

  const openNewForm = (preset?: McpPreset) => {
    resetForm();
    setComposerTab("form");
    if (preset) {
      setName(preset.name);
      setTransport(preset.transport);
      setCommand(preset.command ?? "npx");
      setArgsText((preset.args ?? []).join(" "));
      setUrl(preset.url ?? "");
      const hints = preset.transport === "http" ? preset.headerHints : preset.envHints;
      setKvRows((hints ?? []).map((k) => ({ key: k, value: "" })));
    }
    setComposerOpen(true);
  };

  const openEditForm = (srv: McpServerRecord) => {
    setEditingId(srv.id);
    setComposerTab("form");
    setName(srv.name);
    setTransport(srv.transport);
    setScope(srv.scope);
    setCommand(srv.command || "npx");
    setArgsText(srv.args.join(" "));
    setUrl(srv.url || "");
    const keys = srv.transport === "http" ? srv.headerKeys : srv.envKeys;
    setKvRows(keys.map((k) => ({ key: k, value: "", isExistingSecret: true })));
    setError(null);
    setComposerOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const kvMap: Record<string, string> = {};
      for (const row of kvRows) {
        const k = row.key.trim();
        if (!k) continue;
        if (row.isExistingSecret && !row.value) {
          kvMap[k] = "__KEEP_EXISTING__";
        } else if (row.value) {
          kvMap[k] = row.value;
        }
      }
      const payload = {
        name: name.trim(),
        transport,
        command: transport === "stdio" ? command.trim() : "",
        args: transport === "stdio" ? splitArgsString(argsText) : [],
        url: transport === "http" ? url.trim() : "",
        env: transport === "stdio" ? kvMap : {},
        headers: transport === "http" ? kvMap : {},
        scope: scope === "project" && activeProject ? "project" : ("global" as McpScope),
        projectId: scope === "project" && activeProject ? activeProject.id : null,
      };
      const saved = editingId
        ? await api.updateMcpServer(editingId, payload)
        : await api.saveMcpServer(payload);

      setComposerOpen(false);
      resetForm();
      await loadServers(true);
      const syncMsg =
        saved.syncedProviders.length > 0
          ? ` Synced to ${saved.syncedProviders.join(", ")}.`
          : "";
      setNotice(
        `${editingId ? "Updated" : "Added"} MCP server "${saved.name}".${syncMsg}${
          saved.syncWarnings?.length ? ` ${saved.syncWarnings[0]}` : ""
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleImportText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importText.trim() || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.importMcpServers({
        text: importText,
        scope: scope === "project" && activeProject ? "project" : "global",
        projectId: scope === "project" && activeProject ? activeProject.id : null,
      });
      setComposerOpen(false);
      resetForm();
      await loadServers(true);
      const names = res.servers.map((s) => s.name).join(", ");
      setNotice(
        `Imported ${res.servers.length} MCP ${res.servers.length === 1 ? "server" : "servers"}: ${names}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const setBusy = (id: string, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleToggleEnabled = async (srv: McpServerRecord, nextEnabled: boolean) => {
    setBusy(srv.id, true);
    setError(null);
    try {
      await api.updateMcpServer(srv.id, { enabled: nextEnabled });
      await loadServers(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update MCP server.");
    } finally {
      setBusy(srv.id, false);
    }
  };

  const handleTest = async (srv: McpServerRecord) => {
    setBusy(srv.id, true);
    try {
      const res = await api.testMcpServer(srv.id);
      setTestResults((prev) => ({ ...prev, [srv.id]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [srv.id]: {
          ok: false,
          latencyMs: 0,
          detail: err instanceof Error ? err.message : "Probe failed.",
        },
      }));
    } finally {
      setBusy(srv.id, false);
    }
  };

  const handleDelete = (srv: McpServerRecord) => {
    const runDelete = async () => {
      setBusy(srv.id, true);
      setError(null);
      try {
        await api.deleteMcpServer(srv.id, srv.projectId);
        await loadServers(true);
        setNotice(`Removed MCP server "${srv.name}".`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not delete MCP server.");
      } finally {
        setBusy(srv.id, false);
      }
    };

    if (onRequestConfirm) {
      onRequestConfirm({
        title: `Remove "${srv.name}"?`,
        body:
          srv.scope === "global"
            ? "This removes the MCP server from SpruceFable and unsyncs it from Antigravity and Codex."
            : "This removes the project-scoped MCP server from SpruceFable.",
        confirmLabel: "Remove server",
        destructive: true,
        onConfirm: runDelete,
      });
    } else {
      void runDelete();
    }
  };

  return (
    <div className="space-y-4">
      {/* Header row */}
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12px] text-[var(--ink-muted)] leading-snug pt-0.5">
          Connect external tools via stdio or HTTP. You can also type{" "}
          <code className="font-mono text-[11px] text-[var(--ink-secondary)]">
            /mcp add &lt;name&gt; &lt;url-or-command&gt;
          </code>{" "}
          in chat.
        </p>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadServers(true)}
            aria-label="Refresh MCP servers"
            className="w-7 h-7 rounded-md border border-[var(--border)] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => {
              if (composerOpen && !editingId) {
                setComposerOpen(false);
                resetForm();
              } else {
                openNewForm();
              }
            }}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[12px] font-medium cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add server</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-3 py-2 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] text-[var(--danger)] text-[12px] flex items-center justify-between gap-2"
        >
          <span>{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="cursor-pointer opacity-75 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="px-3 py-2 rounded-lg border border-[var(--success)]/35 bg-[var(--success-soft)]/50 text-[var(--success)] text-[12px] flex items-center justify-between gap-2"
        >
          <span>{notice}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setNotice(null)}
            className="cursor-pointer opacity-75 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Add / Edit inline composer */}
      {composerOpen && (
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-3.5 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[12.5px] font-semibold text-[var(--ink)]">
                {editingId ? `Edit "${name}"` : "Add MCP server"}
              </span>
              {!editingId && (
                <div className="inline-flex p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)]">
                  <button
                    type="button"
                    onClick={() => setComposerTab("form")}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      composerTab === "form"
                        ? "bg-[var(--bg-surface)] text-[var(--ink)]"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    Form
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerTab("import")}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      composerTab === "import"
                        ? "bg-[var(--bg-surface)] text-[var(--ink)]"
                        : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Code2 className="w-3 h-3" />
                    <span>Paste JSON / CLI</span>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setComposerOpen(false);
                resetForm();
              }}
              aria-label="Close MCP form"
              className="w-6 h-6 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {composerTab === "import" && !editingId ? (
            <form onSubmit={handleImportText} className="p-3.5 space-y-3">
              <textarea
                rows={6}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={`Paste Claude/Cursor mcpServers JSON or a CLI command:\n{\n  "mcpServers": {\n    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] }\n  }\n}\n\nOr: /mcp add stripe https://mcp.stripe.com`}
                className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[11.5px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)] leading-relaxed resize-y"
              />
              <div className="flex items-center justify-between gap-2 flex-wrap">
                {activeProject ? (
                  <div className="inline-flex p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11px]">
                    <button
                      type="button"
                      onClick={() => setScope("global")}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        scope === "global"
                          ? "bg-[var(--bg-surface)] text-[var(--ink)] font-medium"
                          : "text-[var(--ink-muted)]"
                      }`}
                    >
                      Global
                    </button>
                    <button
                      type="button"
                      onClick={() => setScope("project")}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        scope === "project"
                          ? "bg-[var(--bg-surface)] text-[var(--ink)] font-medium"
                          : "text-[var(--ink-muted)]"
                      }`}
                    >
                      {activeProject.name} only
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    Saved globally and synced to local CLIs
                  </span>
                )}
                <button
                  type="submit"
                  disabled={saving || !importText.trim()}
                  className="h-7 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>Import</span>
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSaveForm} className="p-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--ink-secondary)]">
                    Server name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. github, stripe, postgres"
                    required
                    className="w-full h-8 px-2.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--ink-secondary)]">
                    Transport
                  </label>
                  <div className="grid grid-cols-2 p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] h-8">
                    <button
                      type="button"
                      onClick={() => {
                        setTransport("stdio");
                        setKvRows([]);
                      }}
                      className={`rounded text-[11.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                        transport === "stdio"
                          ? "bg-[var(--bg-surface)] text-[var(--ink)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <Terminal className="w-3 h-3" />
                      <span>Local Stdio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTransport("http");
                        setKvRows([]);
                      }}
                      className={`rounded text-[11.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                        transport === "http"
                          ? "bg-[var(--bg-surface)] text-[var(--ink)]"
                          : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <Globe className="w-3 h-3" />
                      <span>Remote HTTP</span>
                    </button>
                  </div>
                </div>
              </div>

              {transport === "stdio" ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-[var(--ink-secondary)]">
                      Command
                    </label>
                    <input
                      type="text"
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      placeholder="npx"
                      required
                      className="w-full h-8 px-2.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12px] font-mono text-[var(--ink)]"
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-1">
                    <label className="block text-[11px] font-medium text-[var(--ink-secondary)]">
                      Arguments
                    </label>
                    <input
                      type="text"
                      value={argsText}
                      onChange={(e) => setArgsText(e.target.value)}
                      placeholder="-y @modelcontextprotocol/server-github"
                      className="w-full h-8 px-2.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--ink-secondary)]">
                    Endpoint URL
                  </label>
                  <input
                    type="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                    required
                    className="w-full h-8 px-2.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                  />
                </div>
              )}

              {/* Environment variables (stdio) or HTTP Headers (http) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--ink-secondary)] inline-flex items-center gap-1">
                    <KeyRound className="w-3 h-3 text-[var(--ink-muted)]" />
                    <span>{transport === "http" ? "HTTP headers" : "Environment variables"}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setKvRows((prev) => [...prev, { key: "", value: "" }])}
                    className="text-[11px] text-[var(--accent-ink)] hover:underline cursor-pointer"
                  >
                    + Add {transport === "http" ? "header" : "variable"}
                  </button>
                </div>
                {kvRows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={row.key}
                      onChange={(e) =>
                        setKvRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r))
                        )
                      }
                      placeholder={transport === "http" ? "Authorization" : "API_KEY"}
                      className="w-40 h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] font-mono text-[var(--ink)]"
                    />
                    <input
                      type="password"
                      value={row.value}
                      onChange={(e) =>
                        setKvRows((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? { ...r, value: e.target.value, isExistingSecret: false }
                              : r
                          )
                        )
                      }
                      placeholder={
                        row.isExistingSecret
                          ? "Saved secret (leave blank to keep)"
                          : transport === "http"
                            ? "Bearer ..."
                            : "secret value"
                      }
                      className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11.5px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                    />
                    <button
                      type="button"
                      aria-label="Remove row"
                      onClick={() => setKvRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="w-7 h-7 rounded text-[var(--ink-muted)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
                {activeProject ? (
                  <div className="inline-flex p-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border)] text-[11px]">
                    <button
                      type="button"
                      onClick={() => setScope("global")}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        scope === "global"
                          ? "bg-[var(--bg-surface)] text-[var(--ink)] font-medium"
                          : "text-[var(--ink-muted)]"
                      }`}
                    >
                      Global (AGY + Codex)
                    </button>
                    <button
                      type="button"
                      onClick={() => setScope("project")}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        scope === "project"
                          ? "bg-[var(--bg-surface)] text-[var(--ink)] font-medium"
                          : "text-[var(--ink-muted)]"
                      }`}
                    >
                      {activeProject.name} only
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    Global scope syncs to Antigravity and Codex
                  </span>
                )}

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setComposerOpen(false);
                      resetForm();
                    }}
                    className="h-7 px-2.5 rounded-md text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle-hover)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || !name.trim()}
                    className="h-7 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                  >
                    {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{editingId ? "Save changes" : "Add & connect"}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      {/* SpruceFable-managed MCP servers */}
      {loading && servers.length === 0 ? (
        <div className="py-8 flex items-center justify-center gap-2 text-[12px] text-[var(--ink-muted)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-ink)]" />
          <span>Loading MCP servers...</span>
        </div>
      ) : servers.length > 0 ? (
        <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
          {servers.map((srv) => {
            const busy = busyIds.has(srv.id);
            const testRes = testResults[srv.id];
            const targetText =
              srv.transport === "http"
                ? srv.url
                : [srv.command, ...srv.args].filter(Boolean).join(" ");
            const secretCount = srv.transport === "http" ? srv.headerKeys.length : srv.envKeys.length;

            return (
              <div key={srv.id} className="py-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div className="pt-0.5 shrink-0">
                      <ToggleSwitch
                        checked={srv.enabled}
                        disabled={busy}
                        ariaLabel={srv.enabled ? `Disable ${srv.name}` : `Enable ${srv.name}`}
                        onChange={(v) => void handleToggleEnabled(srv, v)}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[13px] font-medium font-mono ${
                            srv.enabled ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"
                          }`}
                        >
                          {srv.name}
                        </span>
                        <span className="px-1.5 py-0.25 rounded text-[10px] font-mono bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                          {srv.transport}
                        </span>
                        {srv.scope === "project" && (
                          <span className="px-1.5 py-0.25 rounded text-[10px] bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                            {srv.projectName || "Project"}
                          </span>
                        )}
                        {secretCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-[var(--ink-muted)]">
                            <KeyRound className="w-2.5 h-2.5" />
                            <span>
                              {secretCount} {srv.transport === "http" ? "hdr" : "env"}
                            </span>
                          </span>
                        )}
                      </div>
                      <div className="text-[11.5px] font-mono text-[var(--ink-secondary)] truncate mt-0.5">
                        {targetText}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTest(srv)}
                      title="Test connectivity or command availability"
                      className="h-6 px-2 rounded border border-[var(--border)] hover:border-[var(--border-strong)] bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                    >
                      {busy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Wifi className="w-3 h-3" />
                      )}
                      <span>Test</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openEditForm(srv)}
                      aria-label={`Edit ${srv.name}`}
                      className="w-6 h-6 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDelete(srv)}
                      aria-label={`Delete ${srv.name}`}
                      className="w-6 h-6 rounded text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {testRes && (
                  <div
                    className={`ml-9 text-[11px] flex items-center gap-1.5 ${
                      testRes.ok ? "text-[var(--success)]" : "text-[var(--danger)]"
                    }`}
                  >
                    {testRes.ok ? (
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3 h-3 shrink-0" />
                    )}
                    <span className="truncate">{testRes.detail}</span>
                    {testRes.latencyMs > 0 && (
                      <span className="font-mono opacity-75 shrink-0">{testRes.latencyMs}ms</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="py-5 text-center space-y-1 border-y border-[var(--border)]">
          <Plug className="w-5 h-5 mx-auto text-[var(--ink-muted)] opacity-70" />
          <p className="text-[12.5px] font-medium text-[var(--ink)]">
            No custom MCP servers added in SpruceFable yet
          </p>
          <p className="text-[11.5px] text-[var(--ink-muted)]">
            Pick a preset below, paste a JSON config, or run /mcp add in chat.
          </p>
        </div>
      )}

      {/* Quick Presets */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--ink-muted)]">
            <Sparkles className="w-3 h-3" />
            <span>Quick presets</span>
          </span>
          {servers.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPresets((s) => !s)}
              className="text-[11px] text-[var(--accent-ink)] hover:underline cursor-pointer"
            >
              {showPresets ? "Hide" : "Browse presets"}
            </button>
          )}
        </div>

        {(servers.length === 0 || showPresets) && (
          <div className="grid grid-cols-2 gap-2">
            {MCP_PRESETS.map((preset) => {
              const alreadyAdded = managedNames.has(preset.name);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => openNewForm(preset)}
                  className="p-2.5 rounded-lg border border-[var(--border)] hover:border-[var(--border-strong)] bg-[var(--bg-surface)]/55 hover:bg-[var(--bg-surface)] text-left cursor-pointer transition-colors"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[12px] font-medium text-[var(--ink)] truncate">
                      {preset.label}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--ink-muted)] shrink-0">
                      {alreadyAdded ? "Added" : preset.transport}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--ink-muted)] truncate mt-0.5">
                    {preset.description}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Detected servers from local Antigravity / Codex CLIs */}
      {externalDetected.length > 0 && (
        <div className="pt-2 border-t border-[var(--border)] space-y-2">
          <button
            type="button"
            onClick={() => setShowDetected((s) => !s)}
            className="w-full flex items-center justify-between text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              {showDetected ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>Detected from local CLIs ({externalDetected.length})</span>
            </span>
            <span className="text-[10.5px] text-[var(--ink-muted)]">Already active</span>
          </button>

          {showDetected && (
            <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3">
              {externalDetected.map((d) => (
                <div
                  key={`${d.providerId}:${d.name}`}
                  className="py-2 flex items-center justify-between gap-2 text-[11.5px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-[var(--ink)] truncate">
                        {d.name}
                      </span>
                      <span className="px-1.5 py-0.25 rounded text-[10px] font-mono bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                        {d.providerId === "codex" ? "Codex" : "AGY"}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--ink-muted)]">
                        {d.transport}
                      </span>
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--ink-muted)] truncate mt-0.5">
                      {d.target}
                    </div>
                  </div>
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      d.enabled ? "bg-[var(--success)]" : "bg-[var(--ink-muted)]/50"
                    }`}
                    title={d.enabled ? "Enabled" : "Disabled"}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
