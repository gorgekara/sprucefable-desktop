import React, { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Globe,
  KeyRound,
  Loader2,
  Plug,
  Settings,
  Terminal,
} from "lucide-react";
import type { McpScope, McpTransport } from "@shared/types";
import { api } from "../lib/api";

export interface SuggestedMcpSecretHint {
  key: string;
  placeholder?: string;
  secret?: boolean;
}

export interface SuggestedMcpServer {
  name: string;
  description?: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  scope?: McpScope;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  envHints?: SuggestedMcpSecretHint[];
  headerHints?: SuggestedMcpSecretHint[];
}

export interface ParsedMcpInstallBlock {
  title: string;
  servers: SuggestedMcpServer[];
}

function normalizeHints(raw: unknown): SuggestedMcpSecretHint[] {
  if (!Array.isArray(raw)) return [];
  const out: SuggestedMcpSecretHint[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push({ key: item.trim(), secret: true });
    } else if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const key = String(obj.key ?? obj.name ?? "").trim();
      if (!key) continue;
      out.push({
        key,
        placeholder: typeof obj.placeholder === "string" ? obj.placeholder : undefined,
        secret: obj.secret !== false,
      });
    }
  }
  return out;
}

export function extractMcpInstallBlocks(content: string): {
  cleanedContent: string;
  blocks: ParsedMcpInstallBlock[];
} {
  if (!content || !content.includes("bldy-mcp")) {
    return { cleanedContent: content, blocks: [] };
  }
  const blocks: ParsedMcpInstallBlock[] = [];
  const rx = /```bldy-mcp\s*\n([\s\S]*?)```/gi;
  const cleanedContent = content.replace(rx, (fullMatch, jsonBody: string) => {
    try {
      const parsed = JSON.parse(jsonBody.trim()) as Record<string, unknown>;
      const rawList = Array.isArray(parsed.servers)
        ? parsed.servers
        : parsed.name
          ? [parsed]
          : [];
      const servers: SuggestedMcpServer[] = [];
      for (const rawItem of rawList) {
        if (!rawItem || typeof rawItem !== "object") continue;
        const s = rawItem as Record<string, unknown>;
        const name = String(s.name ?? "").trim();
        const url = String(s.url ?? "").trim();
        const command = String(s.command ?? "").trim();
        if (!name || (!url && !command)) continue;
        const transport: McpTransport =
          s.transport === "http" || (Boolean(url) && !command) ? "http" : "stdio";
        servers.push({
          name,
          description: typeof s.description === "string" ? s.description.trim() : undefined,
          transport,
          command: command || undefined,
          args: Array.isArray(s.args) ? s.args.map(String) : undefined,
          url: url || undefined,
          scope: s.scope === "project" ? "project" : "global",
          env:
            s.env && typeof s.env === "object" && !Array.isArray(s.env)
              ? (s.env as Record<string, string>)
              : undefined,
          headers:
            s.headers && typeof s.headers === "object" && !Array.isArray(s.headers)
              ? (s.headers as Record<string, string>)
              : undefined,
          envHints: normalizeHints(s.envHints),
          headerHints: normalizeHints(s.headerHints),
        });
      }
      if (servers.length === 0) return fullMatch;
      blocks.push({
        title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : "Add MCP Server",
        servers,
      });
      return "";
    } catch {
      return fullMatch;
    }
  });

  return { cleanedContent: cleanedContent.trim(), blocks };
}

interface McpInstallCardProps {
  block: ParsedMcpInstallBlock;
  projectId: string | null;
  onOpenMcpSettings?: () => void;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}

export const McpInstallCard: React.FC<McpInstallCardProps> = ({
  block,
  projectId,
  onOpenMcpSettings,
  onNotify,
}) => {
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [scopeByIdx, setScopeByIdx] = useState<Record<number, McpScope>>({});
  const [statusByIdx, setStatusByIdx] = useState<
    Record<number, { state: "idle" | "saving" | "added" | "error"; detail?: string }>
  >({});

  const handleInstall = async (srv: SuggestedMcpServer, idx: number) => {
    setStatusByIdx((prev) => ({ ...prev, [idx]: { state: "saving" } }));
    try {
      const chosenScope: McpScope =
        scopeByIdx[idx] ?? (srv.scope === "project" && projectId ? "project" : "global");
      const env: Record<string, string> = { ...(srv.env ?? {}) };
      const headers: Record<string, string> = { ...(srv.headers ?? {}) };

      for (const h of srv.envHints ?? []) {
        const val = (secretValues[`${idx}:env:${h.key}`] ?? "").trim();
        if (val) env[h.key] = val;
      }
      for (const h of srv.headerHints ?? []) {
        const val = (secretValues[`${idx}:hdr:${h.key}`] ?? "").trim();
        if (val) headers[h.key] = val;
      }

      const saved = await api.saveMcpServer({
        name: srv.name,
        transport: srv.transport,
        command: srv.command,
        args: srv.args,
        url: srv.url,
        env,
        headers,
        scope: chosenScope,
        projectId: chosenScope === "project" ? projectId : null,
        enabled: true,
      });

      const syncedLabel =
        saved.syncedProviders.length > 0
          ? `Connected (${saved.syncedProviders.join(", ")})`
          : "Connected";
      setStatusByIdx((prev) => ({ ...prev, [idx]: { state: "added", detail: syncedLabel } }));
      onNotify?.("success", `Added MCP server "${saved.name}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not add MCP server.";
      setStatusByIdx((prev) => ({ ...prev, [idx]: { state: "error", detail: msg } }));
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden">
      <div className="px-3.5 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Plug className="w-3.5 h-3.5 text-[var(--accent-ink)] shrink-0" />
          <span className="text-[12.5px] font-semibold text-[var(--ink)] truncate">
            {block.title}
          </span>
        </div>
        {onOpenMcpSettings && (
          <button
            type="button"
            onClick={onOpenMcpSettings}
            className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
          >
            <Settings className="w-3 h-3" />
            <span>All MCP servers</span>
          </button>
        )}
      </div>

      <div className="divide-y divide-[var(--border)]">
        {block.servers.map((srv, idx) => {
          const st = statusByIdx[idx] ?? { state: "idle" };
          const scope = scopeByIdx[idx] ?? (srv.scope === "project" && projectId ? "project" : "global");
          const hints = srv.transport === "http" ? srv.headerHints ?? [] : srv.envHints ?? [];
          const target =
            srv.transport === "http"
              ? srv.url
              : [srv.command, ...(srv.args ?? [])].filter(Boolean).join(" ");

          return (
            <div key={`${srv.name}-${idx}`} className="p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[13px] font-semibold font-mono text-[var(--ink)]">
                      {srv.name}
                    </span>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.25 rounded text-[10px] font-mono bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                      {srv.transport === "http" ? (
                        <Globe className="w-2.5 h-2.5" />
                      ) : (
                        <Terminal className="w-2.5 h-2.5" />
                      )}
                      <span>{srv.transport}</span>
                    </span>
                  </div>
                  {srv.description && (
                    <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                      {srv.description}
                    </p>
                  )}
                  <div className="text-[11px] font-mono text-[var(--ink-muted)] truncate mt-1">
                    {target}
                  </div>
                </div>

                {st.state === "added" ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--success-soft)] text-[var(--success)] text-[11.5px] font-medium shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{st.detail || "Added"}</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={st.state === "saving"}
                    onClick={() => void handleInstall(srv, idx)}
                    className="h-7 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 shrink-0 transition-colors"
                  >
                    {st.state === "saving" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plug className="w-3 h-3" />
                    )}
                    <span>{st.state === "saving" ? "Adding..." : "Add & Connect"}</span>
                  </button>
                )}
              </div>

              {hints.length > 0 && st.state !== "added" && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[10.5px] text-[var(--ink-muted)] inline-flex items-center gap-1">
                    <KeyRound className="w-3 h-3" />
                    <span>
                      Stored locally in SpruceFable (never sent to chat history):
                    </span>
                  </div>
                  {hints.map((hint) => {
                    const fieldKey = `${idx}:${srv.transport === "http" ? "hdr" : "env"}:${hint.key}`;
                    return (
                      <div key={hint.key} className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-[var(--ink-secondary)] shrink-0">
                          {hint.key}
                        </span>
                        <input
                          type={hint.secret === false ? "text" : "password"}
                          value={secretValues[fieldKey] ?? ""}
                          onChange={(e) =>
                            setSecretValues((prev) => ({
                              ...prev,
                              [fieldKey]: e.target.value,
                            }))
                          }
                          placeholder={hint.placeholder || "Enter value (optional)"}
                          className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[11.5px] font-mono text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {projectId && st.state !== "added" && (
                <div className="flex items-center gap-2 text-[11px] text-[var(--ink-muted)]">
                  <span>Scope:</span>
                  <button
                    type="button"
                    onClick={() => setScopeByIdx((prev) => ({ ...prev, [idx]: "global" }))}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      scope === "global"
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)] font-medium"
                        : "hover:text-[var(--ink)]"
                    }`}
                  >
                    Global
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeByIdx((prev) => ({ ...prev, [idx]: "project" }))}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      scope === "project"
                        ? "bg-[var(--bg-subtle-hover)] text-[var(--ink)] font-medium"
                        : "hover:text-[var(--ink)]"
                    }`}
                  >
                    This project only
                  </button>
                </div>
              )}

              {st.state === "error" && st.detail && (
                <div className="text-[11.5px] text-[var(--danger)] flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{st.detail}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
