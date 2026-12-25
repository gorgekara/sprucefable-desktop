import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  MessagesSquare,
  Play,
  Sparkles,
  User,
} from "lucide-react";
import type { ExpertSummary, ForumConsensus } from "@shared/types";
import { ExpertCharacter } from "./ExpertCharacter";

export interface InlineForumPayload {
  topicId: string;
  title: string;
  prompt: string;
  status: string;
  depth?: string;
  participants: Array<{
    slug: string;
    name: string;
    field: string;
    color: string;
    role: "manager" | "specialist";
  }>;
  consensus: ForumConsensus | null;
  posts: Array<{
    id: string;
    authorType: "expert" | "user";
    authorSlug: string;
    authorName: string;
    authorRole: string;
    authorColor: string;
    kind: string;
    round: number;
    content: string;
    citations?: Array<{ title: string; sourceUrl?: string | null }>;
    createdAt: string;
  }>;
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function extractInlineForumBlocks(content: string): {
  forums: InlineForumPayload[];
  cleanedContent: string;
} {
  const forums: InlineForumPayload[] = [];
  const rx = /```bldy-forum\s*\r?\n([\s\S]*?)```/gi;
  const cleanedContent = content
    .replace(rx, (_full, jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText.trim()) as InlineForumPayload;
        if (parsed && typeof parsed === "object" && typeof parsed.topicId === "string") {
          forums.push(parsed);
          return "";
        }
      } catch {
        // Leave malformed block intact
      }
      return _full;
    })
    .trim();
  return { forums, cleanedContent };
}

interface InlineForumCardProps {
  forum: InlineForumPayload;
  experts: ExpertSummary[];
  renderMarkdown: (md: string, compact?: boolean) => React.ReactNode;
  onOpenInForum: (topicId: string) => void;
  onBuildConsensus?: (promptText: string) => void;
}

const KIND_BADGE: Record<string, { label: string; cls: string }> = {
  opening: { label: "Opening", cls: "bg-[var(--bg-subtle)] text-[var(--ink-muted)]" },
  position: { label: "Position", cls: "bg-[var(--accent-soft)] text-[var(--accent-ink)]" },
  concern: { label: "Concern", cls: "bg-[var(--warning-soft)] text-[var(--warning)]" },
  refinement: { label: "Refinement", cls: "bg-[var(--bg-subtle-hover)] text-[var(--ink-secondary)]" },
  agreement: { label: "Aligned", cls: "bg-[var(--success-soft)] text-[var(--success)]" },
  decision: { label: "Consensus", cls: "bg-[var(--success-soft)] text-[var(--success)]" },
  user_note: { label: "You", cls: "bg-[var(--bg-subtle)] text-[var(--ink)]" },
};

export const InlineForumCard: React.FC<InlineForumCardProps> = ({
  forum,
  experts,
  renderMarkdown,
  onOpenInForum,
  onBuildConsensus,
}) => {
  const [showTranscript, setShowTranscript] = useState(!forum.consensus);

  const expertBySlug = new Map(experts.map((e) => [e.slug, e]));
  const discussionPosts = forum.posts.filter((p) => p.kind !== "opening");
  const isAligned = forum.status === "aligned" && Boolean(forum.consensus);

  const buildImplementationPrompt = () => {
    const c = forum.consensus;
    if (!c) return `Implement the plan discussed in Team Forum for: ${forum.title}`;
    const lines = [
      `Implement the Team Forum consensus for "${forum.title}":`,
      "",
      `Consensus: ${c.summary}`,
    ];
    if (c.decisions.length > 0) {
      lines.push("", "Decisions:");
      for (const d of c.decisions) lines.push(`- ${d}`);
    }
    if (c.tradeoffs.length > 0) {
      lines.push("", "Tradeoffs to respect:");
      for (const t of c.tradeoffs) lines.push(`- ${t}`);
    }
    if (c.actionItems.length > 0) {
      lines.push("", "Action items:");
      for (const a of c.actionItems) lines.push(`- (@${a.ownerSlug}) ${a.task}`);
    }
    return lines.join("\n");
  };

  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--bg-sidebar)]/65 flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0 space-y-1 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-ink)] text-[10.5px] font-semibold">
              <MessagesSquare className="w-3 h-3" />
              <span>Team Forum</span>
            </span>
            {isAligned ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--success-soft)] text-[var(--success)] text-[10.5px] font-semibold">
                <CheckCircle2 className="w-3 h-3" />
                <span>Aligned</span>
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--ink-muted)] text-[10.5px] font-medium">
                {forum.status}
              </span>
            )}
            <span className="text-[11px] text-[var(--ink-muted)]">
              {forum.participants.length} experts · {discussionPosts.length}{" "}
              {discussionPosts.length === 1 ? "post" : "posts"}
            </span>
          </div>
          <h4 className="text-[13.5px] font-semibold text-[var(--ink)] leading-snug">
            {forum.title}
          </h4>
          {forum.participants.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
              {forum.participants.map((p) => {
                const ex = expertBySlug.get(p.slug);
                return (
                  <span
                    key={p.slug}
                    className="inline-flex items-center gap-1 pl-1 pr-2 py-0.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] text-[var(--ink-secondary)]"
                  >
                    <ExpertCharacter
                      slug={p.slug}
                      color={ex?.color ?? p.color}
                      avatar={ex?.avatar}
                      category={ex?.category}
                      role={p.role}
                      size={16}
                    />
                    <span>{p.name.split(/[&,]/)[0].trim()}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenInForum(forum.topicId)}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Reply / Open</span>
          </button>
          {forum.consensus && onBuildConsensus && (
            <button
              type="button"
              onClick={() => onBuildConsensus(buildImplementationPrompt())}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--on-accent)] text-[11px] font-medium cursor-pointer transition-colors"
            >
              <Play className="w-3 h-3" />
              <span>Build plan</span>
            </button>
          )}
        </div>
      </div>

      {/* Consensus Summary */}
      {forum.consensus && (
        <div className="p-3.5 space-y-3 border-b border-[var(--border)] bg-[var(--success-soft)]/18">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--success)]">
              <Sparkles className="w-3 h-3" />
              <span>Team Consensus</span>
            </div>
            <p className="text-[13px] text-[var(--ink)] leading-relaxed">
              {forum.consensus.summary}
            </p>
          </div>

          {forum.consensus.decisions.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Key Decisions
              </div>
              <ul className="space-y-1 m-0 pl-0 list-none">
                {forum.consensus.decisions.map((d, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2 text-[12px] text-[var(--ink-secondary)] leading-snug"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0 mt-0.5" />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {forum.consensus.actionItems.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Action Plan
              </div>
              <div className="space-y-1">
                {forum.consensus.actionItems.map((act, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)]/75 border border-[var(--border)] text-[12px] text-[var(--ink)]"
                  >
                    <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] shrink-0">
                      @{act.ownerSlug}
                    </span>
                    <span className="leading-snug">{act.task}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {forum.consensus.tradeoffs.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Tradeoffs Noted
              </div>
              <ul className="space-y-0.5 m-0 pl-4 text-[11.5px] text-[var(--ink-muted)] list-disc">
                {forum.consensus.tradeoffs.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Round-by-Round Expert Posts */}
      {discussionPosts.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center gap-1.5">
              {showTranscript ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>
                {showTranscript ? "Hide expert discussion" : "Read expert discussion"} ({discussionPosts.length}{" "}
                {discussionPosts.length === 1 ? "post" : "posts"})
              </span>
            </span>
          </button>

          {showTranscript && (
            <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-[var(--border)] bg-[var(--bg-canvas)]/45">
              {discussionPosts.map((post) => {
                const ex = expertBySlug.get(post.authorSlug);
                const badge = KIND_BADGE[post.kind] ?? {
                  label: post.kind,
                  cls: "bg-[var(--bg-subtle)] text-[var(--ink-muted)]",
                };
                return (
                  <div
                    key={post.id}
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {post.authorType === "user" ? (
                          <span className="w-5 h-5 rounded-md bg-[var(--bg-subtle-hover)] border border-[var(--border-strong)] text-[var(--ink)] inline-flex items-center justify-center shrink-0">
                            <User className="w-3 h-3" />
                          </span>
                        ) : (
                          <ExpertCharacter
                            slug={post.authorSlug}
                            color={ex?.color ?? post.authorColor}
                            avatar={ex?.avatar}
                            category={ex?.category}
                            role={post.authorRole === "manager" ? "manager" : "specialist"}
                            size={20}
                          />
                        )}
                        <span className="text-[12px] font-semibold text-[var(--ink)] truncate">
                          {post.authorName}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      {post.round > 0 && (
                        <span className="text-[10px] font-mono text-[var(--ink-muted)] shrink-0">
                          Round {post.round}
                        </span>
                      )}
                    </div>
                    <div className="text-[12.5px] text-[var(--ink-secondary)]">
                      {renderMarkdown(post.content, true)}
                    </div>
                    {post.citations && post.citations.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {post.citations.slice(0, 3).map((cit, ci) =>
                          isSafeHttpUrl(cit.sourceUrl) ? (
                            <a
                              key={ci}
                              href={cit.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[10px] text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                            >
                              <span className="truncate max-w-[160px]">{cit.title}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          ) : (
                            <span
                              key={ci}
                              className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border)] text-[10px] text-[var(--ink-muted)]"
                            >
                              {cit.title}
                            </span>
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
