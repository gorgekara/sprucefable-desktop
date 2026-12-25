import { expertGuidance } from "./expertGuidance.js";
import crypto from "node:crypto";
import type {
  ExpertConsultationItem,
  ExpertDetail,
  ExpertSummary,
  ForumActionItem,
  ForumConsensus,
  ForumDiscussionDepth,
  ForumParticipant,
  ForumPost,
  ForumPostKind,
  ForumTopic,
  Project,
  ReferenceCitation,
  TeamOrchestration,
} from "../../shared/types.js";
import type { HarnessDb } from "../db.js";
import type { ProjectHandoffService } from "../handoffService.js";
import type { AgentProvider } from "../providers/types.js";
import type { WsHub } from "../wsHub.js";
import {
  extractExplicitMentions,
  pullExpertKnowledge,
  routeSpecialistsLocally,
} from "./router.js";
import type { ExpertStore } from "./store.js";

interface SpecialistPostSchemaOutput {
  kind: "position" | "concern" | "refinement" | "agreement";
  reply_to_slug?: string;
  content: string;
}

interface PmDecisionSchemaOutput {
  post_content: string;
  summary: string;
  decisions: string[];
  tradeoffs: string[];
  action_items: Array<{
    owner_slug: string;
    task: string;
  }>;
}

const SPECIALIST_POST_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    kind: {
      type: "string",
      enum: ["position", "concern", "refinement", "agreement"],
    },
    reply_to_slug: { type: "string" },
    content: { type: "string" },
  },
  required: ["kind", "content"],
};

const PM_DECISION_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    post_content: { type: "string" },
    summary: { type: "string" },
    decisions: {
      type: "array",
      items: { type: "string" },
    },
    tradeoffs: {
      type: "array",
      items: { type: "string" },
    },
    action_items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          owner_slug: { type: "string" },
          task: { type: "string" },
        },
        required: ["owner_slug", "task"],
      },
    },
  },
  required: ["post_content", "summary", "decisions", "tradeoffs", "action_items"],
};

const AT_FORUM_MENTION_RX = /(?<![A-Za-z0-9._-])@forum\b/i;
const SLASH_FORUM_RX = /^\s*\/forum\b/i;
// Only trigger on explicit team-forum convening phrases so coding prompts ("build a forum modal") are never hijacked
const NATURAL_FORUM_TRIGGER_RX =
  /^\s*(?:please\s+)?(?:convene|run|start|trigger|launch)\s+(?:a\s+|the\s+)?team\s+forum\b/i;

export interface ForumChatTrigger {
  topicPrompt: string;
  depth: ForumDiscussionDepth;
  participantSlugs: string[];
}

export function parseForumChatTrigger(
  prompt: string,
  experts: ExpertSummary[]
): ForumChatTrigger | null {
  const raw = prompt.trim();
  if (!raw) return null;

  const hasAtForum = AT_FORUM_MENTION_RX.test(raw);
  const hasSlashForum = SLASH_FORUM_RX.test(raw);
  const hasNaturalTrigger = NATURAL_FORUM_TRIGGER_RX.test(raw);
  if (!hasAtForum && !hasSlashForum && !hasNaturalTrigger) {
    return null;
  }

  const explicitSlugs = Array.from(extractExplicitMentions(raw, experts)).filter(
    (s) => s !== "project-manager"
  );

  let cleaned = raw;
  if (hasSlashForum) {
    cleaned = cleaned.replace(/^\s*\/forum\b[:\s,-]*/i, "");
  }
  if (hasAtForum) {
    cleaned = cleaned.replace(/(?<![A-Za-z0-9._-])@forum\b[:\s,-]*/gi, " ");
  }
  if (hasNaturalTrigger) {
    cleaned = cleaned.replace(
      /^\s*(?:please\s+)?(?:convene|run|start|trigger|launch)\s+(?:a\s+|the\s+)?team\s+forum\b(?:\s+(?:on|about|for|to)\b)?[:\s,-]*/i,
      " "
    );
  }
  // Strip @specialist tokens, short aliases (@x, @qa, @ui, @pm, etc.), and @project-manager so derived titles stay clean
  const stripTokens = new Set<string>([
    ...explicitSlugs,
    "pm",
    "project-manager",
    "x",
    "twitter",
    "qa",
    "ui",
    "ux",
    "sec",
    "db",
    "ops",
    "fe",
    "be",
    "ai",
    "seo",
    "ship",
    "deploy",
    "release",
    "gatekeeper",
    "ios",
    "mac",
  ]);
  for (const tok of stripTokens) {
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cleaned = cleaned.replace(new RegExp(`(?<![A-Za-z0-9._-])@${escaped}\\b[,:\\s]*`, "gi"), " ");
  }
  cleaned = cleaned.replace(/\s+/g, " ").trim();

  let depth: ForumDiscussionDepth = "full";
  if (/^(?:quick|brief)\b[:\s,-]*/i.test(cleaned)) {
    depth = "quick";
    cleaned = cleaned.replace(/^(?:quick|brief)\b[:\s,-]*/i, "").trim();
  } else if (/\s+(?:--quick|--brief)\b/i.test(cleaned)) {
    depth = "quick";
    cleaned = cleaned.replace(/\s+(?:--quick|--brief)\b/gi, "").trim();
  }

  return {
    topicPrompt: cleaned,
    depth,
    participantSlugs: explicitSlugs,
  };
}

export function formatForumInlineBlock(topic: ForumTopic, posts: ForumPost[]): string {
  const payload = {
    topicId: topic.id,
    title: topic.title,
    prompt: topic.prompt,
    status: topic.status,
    depth: topic.depth,
    participants: topic.participants.map((p) => ({
      slug: p.slug,
      name: p.name,
      field: p.field,
      color: p.color,
      role: p.role,
    })),
    consensus: topic.consensus,
    posts: posts.map((p) => ({
      id: p.id,
      authorType: p.authorType,
      authorSlug: p.authorSlug,
      authorName: p.authorName,
      authorRole: p.authorRole,
      authorColor: p.authorColor,
      kind: p.kind,
      round: p.round,
      replyToPostId: p.replyToPostId,
      citations: p.citations,
      content: p.content,
      createdAt: p.createdAt,
    })),
  };
  // Escape triple backticks inside serialized JSON so fenced code blocks in posts never close the bldy-forum fence prematurely
  const safeJson = JSON.stringify(payload).replace(/```/g, "\\u0060\\u0060\\u0060");
  return `\`\`\`bldy-forum\n${safeJson}\n\`\`\``;
}

export class ForumEngine {
  private readonly db: HarnessDb;
  private readonly store: ExpertStore;
  private readonly provider: AgentProvider;
  private readonly wsHub: WsHub;
  private readonly handoffService?: ProjectHandoffService;
  private readonly activeRuns = new Map<string, { abort: AbortController; phase: string }>();

  constructor(deps: {
    db: HarnessDb;
    store: ExpertStore;
    provider: AgentProvider;
    wsHub: WsHub;
    handoffService?: ProjectHandoffService;
  }) {
    this.db = deps.db;
    this.store = deps.store;
    this.provider = deps.provider;
    this.wsHub = deps.wsHub;
    this.handoffService = deps.handoffService;
  }

  getLiveState(topicId: string): { isRunning: boolean; phase: string | null } {
    const run = this.activeRuns.get(topicId);
    return { isRunning: Boolean(run), phase: run?.phase ?? null };
  }

  shutdown(): void {
    for (const [topicId, run] of this.activeRuns.entries()) {
      try {
        run.abort.abort();
      } catch {
        // ignore abort error during shutdown
      }
      this.activeRuns.delete(topicId);
      try {
        const existing = this.db.getForumTopic(topicId);
        if (existing && existing.isRunning) {
          this.db.updateForumTopic(topicId, {
            isRunning: false,
            status: existing.consensus ? "aligned" : "open",
          });
        }
      } catch {
        // DB may already be closing
      }
    }
  }

  stopTopic(topicId: string): boolean {
    const run = this.activeRuns.get(topicId);
    if (run) {
      run.abort.abort();
      this.activeRuns.delete(topicId);
    }
    const existing = this.db.getForumTopic(topicId);
    if (!existing) return false;
    const updated = this.db.updateForumTopic(topicId, {
      isRunning: false,
      status: existing.consensus ? "aligned" : "open",
    });
    if (updated) {
      this.wsHub.broadcast({
        type: "forum.status",
        projectId: updated.projectId,
        topicId: updated.id,
        isRunning: false,
      });
      this.wsHub.broadcast({ type: "forum.topic_updated", topic: updated });
    }
    return true;
  }

  selectParticipants(
    project: Project,
    prompt: string,
    requestedSlugs?: string[]
  ): { manager: ExpertDetail; specialists: ExpertDetail[]; participants: ForumParticipant[] } {
    const manager = this.store.getProjectManager(project);
    const allSummaries = this.store.listProjectExperts(project);
    const allSpecialists = allSummaries.filter((e) => e.role !== "manager");

    const chosen: ExpertDetail[] = [];
    const seen = new Set<string>();

    const addBySlug = (slug: string) => {
      if (slug === manager.slug || seen.has(slug)) return;
      const detail = this.store.getProjectExpert(project, slug);
      if (detail && detail.role !== "manager") {
        seen.add(slug);
        chosen.push(detail);
      }
    };

    if (requestedSlugs && requestedSlugs.length > 0) {
      for (const s of requestedSlugs) addBySlug(s);
    }
    if (chosen.length === 0) {
      const routed = routeSpecialistsLocally(this.db, this.store, project, prompt, 3);
      for (const m of routed) addBySlug(m.expert.slug);

      // Ensure at least 2 specialists join a forum debate whenever available
      if (chosen.length < 2) {
        const autoPool = allSpecialists.filter((s) => s.autoConsult);
        const fallbackPool = autoPool.length > 0 ? autoPool : allSpecialists;
        for (const s of fallbackPool) {
          if (chosen.length >= Math.min(3, fallbackPool.length)) break;
          addBySlug(s.slug);
        }
      }
    }

    const participants: ForumParticipant[] = [
      {
        slug: manager.slug,
        name: manager.name,
        field: manager.field,
        color: manager.color,
        role: "manager",
      },
      ...chosen.map((sp) => ({
        slug: sp.slug,
        name: sp.name,
        field: sp.field,
        color: sp.color,
        role: "specialist" as const,
      })),
    ];

    return { manager, specialists: chosen, participants };
  }

  startTopicDiscussion(
    project: Project,
    input: {
      title?: string;
      prompt: string;
      depth?: ForumDiscussionDepth;
      participantSlugs?: string[];
      sourceThreadId?: string | null;
    }
  ): { topic: ForumTopic; posts: ForumPost[] } {
    const cleanPrompt = input.prompt.trim();
    const derivedTitle =
      input.title && input.title.trim()
        ? input.title.trim()
        : cleanPrompt.replace(/\s+/g, " ").length > 68
          ? `${cleanPrompt.replace(/\s+/g, " ").slice(0, 65)}...`
          : cleanPrompt.replace(/\s+/g, " ");

    const depth: ForumDiscussionDepth = input.depth === "quick" ? "quick" : "full";
    const { manager, specialists, participants } = this.selectParticipants(
      project,
      cleanPrompt,
      input.participantSlugs
    );

    const now = new Date().toISOString();
    const topic = this.db.createForumTopic({
      id: crypto.randomUUID(),
      projectId: project.id,
      sourceThreadId: input.sourceThreadId ?? null,
      title: derivedTitle,
      prompt: cleanPrompt,
      status: "discussing",
      depth,
      participants,
      consensus: null,
      pinned: false,
      isRunning: true,
      createdAt: now,
      updatedAt: now,
    });

    const taskCtx = this.buildTaskContextSnippet(input.sourceThreadId);
    const invitedTags = specialists.map((s) => `@${s.slug}`).join(", ");
    const scopeHeading = taskCtx.taskTitle
      ? `Opening a task alignment discussion for **${taskCtx.taskTitle}**:`
      : `Opening a task alignment discussion for **${project.name}**:`;
    const openingContent =
      specialists.length > 0
        ? [
            scopeHeading,
            "",
            `> ${cleanPrompt}`,
            "",
            `Bringing in ${invitedTags} to debate this task's tradeoffs, flag edge cases, and lock in a concrete implementation plan.`,
          ].join("\n")
        : `${scopeHeading}\n\n> ${cleanPrompt}`;

    const openingPost = this.db.createForumPost({
      id: crypto.randomUUID(),
      topicId: topic.id,
      authorType: "expert",
      authorSlug: manager.slug,
      authorName: manager.name,
      authorRole: "manager",
      authorField: manager.field,
      authorColor: manager.color,
      kind: "opening",
      round: 0,
      replyToPostId: null,
      mentions: specialists.map((s) => s.slug),
      content: openingContent,
      citations: [],
      createdAt: new Date(Date.now() + 5).toISOString(),
    });

    const refreshedTopic = this.db.getForumTopic(topic.id) ?? { ...topic, postCount: 1 };
    this.wsHub.broadcast({ type: "forum.topic_created", topic: refreshedTopic });
    this.wsHub.broadcast({
      type: "forum.post_created",
      projectId: project.id,
      topicId: topic.id,
      post: openingPost,
    });

    void this.runDiscussionPipeline({
      project,
      topic: refreshedTopic,
      manager,
      specialists,
      initialRounds: depth === "full" ? 2 : 1,
      startingRound: 1,
    });

    return { topic: refreshedTopic, posts: [openingPost] };
  }

  async runChatTriggeredForum(
    project: Project,
    input: {
      title?: string;
      prompt: string;
      depth?: ForumDiscussionDepth;
      participantSlugs?: string[];
      sourceThreadId?: string | null;
      provider?: AgentProvider;
      signal?: AbortSignal;
      onTopicCreated?: (
        topic: ForumTopic,
        openingPost: ForumPost,
        manager: ExpertDetail,
        specialists: ExpertDetail[]
      ) => void;
      onPhase?: (phase: string, activeExperts?: string[]) => void;
      onPostSaved?: (post: ForumPost, topic: ForumTopic) => void;
    }
  ): Promise<{ topic: ForumTopic; posts: ForumPost[] }> {
    const cleanPrompt = input.prompt.trim();
    const derivedTitle =
      input.title && input.title.trim()
        ? input.title.trim()
        : cleanPrompt.replace(/\s+/g, " ").length > 68
          ? `${cleanPrompt.replace(/\s+/g, " ").slice(0, 65)}...`
          : cleanPrompt.replace(/\s+/g, " ");

    const depth: ForumDiscussionDepth = input.depth === "quick" ? "quick" : "full";
    const { manager, specialists, participants } = this.selectParticipants(
      project,
      cleanPrompt,
      input.participantSlugs
    );

    const now = new Date().toISOString();
    const topic = this.db.createForumTopic({
      id: crypto.randomUUID(),
      projectId: project.id,
      sourceThreadId: input.sourceThreadId ?? null,
      title: derivedTitle,
      prompt: cleanPrompt,
      status: "discussing",
      depth,
      participants,
      consensus: null,
      pinned: false,
      isRunning: true,
      createdAt: now,
      updatedAt: now,
    });

    const taskCtx = this.buildTaskContextSnippet(input.sourceThreadId);
    const invitedTags = specialists.map((s) => `@${s.slug}`).join(", ");
    const scopeHeading = taskCtx.taskTitle
      ? `Opening a task alignment discussion for **${taskCtx.taskTitle}**:`
      : `Opening a task alignment discussion for **${project.name}**:`;
    const openingContent =
      specialists.length > 0
        ? [
            scopeHeading,
            "",
            `> ${cleanPrompt}`,
            "",
            `Bringing in ${invitedTags} to debate this task's tradeoffs, flag edge cases, and lock in a concrete implementation plan.`,
          ].join("\n")
        : `${scopeHeading}\n\n> ${cleanPrompt}`;

    const openingPost = this.db.createForumPost({
      id: crypto.randomUUID(),
      topicId: topic.id,
      authorType: "expert",
      authorSlug: manager.slug,
      authorName: manager.name,
      authorRole: "manager",
      authorField: manager.field,
      authorColor: manager.color,
      kind: "opening",
      round: 0,
      replyToPostId: null,
      mentions: specialists.map((s) => s.slug),
      content: openingContent,
      citations: [],
      createdAt: new Date(Date.now() + 5).toISOString(),
    });

    const refreshedTopic = this.db.getForumTopic(topic.id) ?? { ...topic, postCount: 1 };
    this.wsHub.broadcast({ type: "forum.topic_created", topic: refreshedTopic });
    this.wsHub.broadcast({
      type: "forum.post_created",
      projectId: project.id,
      topicId: topic.id,
      post: openingPost,
    });
    input.onTopicCreated?.(refreshedTopic, openingPost, manager, specialists);

    await this.runDiscussionPipeline({
      project,
      topic: refreshedTopic,
      manager,
      specialists,
      initialRounds: depth === "full" ? 2 : 1,
      startingRound: 1,
      provider: input.provider,
      externalSignal: input.signal,
      onPhase: input.onPhase,
      onPostSaved: input.onPostSaved,
    });

    const finalTopic = this.db.getForumTopic(topic.id) ?? refreshedTopic;
    const allPosts = this.db.listForumPosts(topic.id);
    return { topic: finalTopic, posts: allPosts };
  }

  postUserReplyAndDiscuss(
    project: Project,
    topic: ForumTopic,
    userContent: string
  ): { topic: ForumTopic; userPost: ForumPost } {
    if (this.activeRuns.has(topic.id)) {
      this.stopTopic(topic.id);
    }

    const allSummaries = this.store.listProjectExperts(project);
    const manager = this.store.getProjectManager(project);
    const mentioned = extractExplicitMentions(userContent, allSummaries);
    const existingPosts = this.db.listForumPosts(topic.id);
    const maxRound = existingPosts.reduce((acc, p) => Math.max(acc, p.round), 0);
    const nextRound = maxRound + 1;

    // Ensure any newly @tagged specialists join the topic participants
    const participantMap = new Map<string, ForumParticipant>();
    for (const p of topic.participants) participantMap.set(p.slug, p);
    for (const slug of mentioned) {
      if (participantMap.has(slug)) continue;
      const detail = this.store.getProjectExpert(project, slug);
      if (detail) {
        participantMap.set(detail.slug, {
          slug: detail.slug,
          name: detail.name,
          field: detail.field,
          color: detail.color,
          role: detail.role,
        });
      }
    }
    const updatedParticipants = Array.from(participantMap.values());

    const userPost = this.db.createForumPost({
      id: crypto.randomUUID(),
      topicId: topic.id,
      authorType: "user",
      authorSlug: "user",
      authorName: "You",
      authorRole: "user",
      authorField: "Project Owner",
      authorColor: "#a5abff",
      kind: "user_note",
      round: nextRound,
      replyToPostId: existingPosts[existingPosts.length - 1]?.id ?? null,
      mentions: Array.from(mentioned),
      content: userContent.trim(),
      citations: [],
      createdAt: new Date().toISOString(),
    });

    const updatedTopic = this.db.updateForumTopic(topic.id, {
      participants: updatedParticipants,
      status: "discussing",
      isRunning: true,
    });
    if (!updatedTopic) {
      throw new Error("Forum topic was deleted.");
    }

    this.wsHub.broadcast({
      type: "forum.post_created",
      projectId: project.id,
      topicId: topic.id,
      post: userPost,
    });
    this.wsHub.broadcast({ type: "forum.topic_updated", topic: updatedTopic });

    // Pick respondents: if user explicitly tagged ONLY the manager, let only the manager answer;
    // otherwise use explicitly tagged specialists, or all participating specialists.
    const taggedSpecialists = Array.from(mentioned)
      .filter((slug) => slug !== manager.slug)
      .map((slug) => this.store.getProjectExpert(project, slug))
      .filter((d): d is ExpertDetail => Boolean(d && d.role !== "manager"));

    const allTopicSpecialists = updatedParticipants
      .filter((p) => p.role !== "manager")
      .map((p) => this.store.getProjectExpert(project, p.slug))
      .filter((d): d is ExpertDetail => Boolean(d));

    const managerOnlyTagged = mentioned.has(manager.slug) && taggedSpecialists.length === 0;
    const respondents = managerOnlyTagged
      ? []
      : taggedSpecialists.length > 0
        ? taggedSpecialists
        : allTopicSpecialists;

    void this.runDiscussionPipeline({
      project,
      topic: updatedTopic,
      manager,
      specialists: respondents,
      roomSpecialists: allTopicSpecialists,
      initialRounds: 1,
      startingRound: nextRound,
      focusGuidance: `The user just chimed into the discussion with: "${userContent.trim()}". Address their point directly and update your team alignment accordingly.`,
    });

    return { topic: updatedTopic, userPost };
  }

  runAdditionalRound(project: Project, topic: ForumTopic): ForumTopic {
    if (this.activeRuns.has(topic.id)) {
      return topic;
    }
    const manager = this.store.getProjectManager(project);
    const existingPosts = this.db.listForumPosts(topic.id);
    const nextRound = existingPosts.reduce((acc, p) => Math.max(acc, p.round), 0) + 1;

    const specialists = topic.participants
      .filter((p) => p.role !== "manager")
      .map((p) => this.store.getProjectExpert(project, p.slug))
      .filter((d): d is ExpertDetail => Boolean(d));

    const updated = this.db.updateForumTopic(topic.id, {
      status: "discussing",
      isRunning: true,
    });
    if (!updated) {
      throw new Error("Forum topic not found.");
    }
    this.wsHub.broadcast({ type: "forum.topic_updated", topic: updated });

    void this.runDiscussionPipeline({
      project,
      topic: updated,
      manager,
      specialists,
      roomSpecialists: specialists,
      initialRounds: 1,
      startingRound: nextRound,
      focusGuidance:
        "Push deeper on unresolved edge cases, challenge weak assumptions from teammates, and tighten the team alignment.",
    });

    return updated;
  }

  recordChatDeliberation(
    project: Project,
    threadId: string,
    prompt: string,
    orchestration: TeamOrchestration,
    consultations: ExpertConsultationItem[]
  ): ForumTopic {
    const manager = this.store.getProjectManager(project);
    const now = Date.now();
    const participants: ForumParticipant[] = [
      {
        slug: manager.slug,
        name: manager.name,
        field: manager.field,
        color: manager.color,
        role: "manager",
      },
      ...consultations.map((c) => ({
        slug: c.slug,
        name: c.name,
        field: c.field,
        color: c.color,
        role: "specialist" as const,
      })),
    ];

    const cleanObjective = orchestration.objective || prompt.replace(/\s+/g, " ").trim();
    const title =
      cleanObjective.length > 68 ? `${cleanObjective.slice(0, 65)}...` : cleanObjective;

    const extractedDecisions = consultations.map((c) => {
      const firstSubstantiveLine = c.brief
        .split("\n")
        .map((l) => l.replace(/^[-*#\s]+/, "").trim())
        .find((l) => l.length > 18 && !/^domain recommendations/i.test(l));
      const detail = firstSubstantiveLine
        ? firstSubstantiveLine.slice(0, 150)
        : c.assignedTask ?? c.reason;
      return `${c.name}: ${detail}`;
    });

    const consensus: ForumConsensus = {
      summary: orchestration.coordinationNotes,
      decisions: extractedDecisions,
      tradeoffs: [],
      actionItems: orchestration.assignments.map((a) => ({
        ownerSlug: a.expertSlug,
        ownerName: a.expertName,
        task: a.task,
      })),
      alignedAt: new Date(now + 100).toISOString(),
    };

    const topic = this.db.createForumTopic({
      id: crypto.randomUUID(),
      projectId: project.id,
      sourceThreadId: threadId,
      title,
      prompt,
      status: "aligned",
      depth: "quick",
      participants,
      consensus,
      pinned: false,
      isRunning: false,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now + 100).toISOString(),
    });

    this.db.createForumPost({
      id: crypto.randomUUID(),
      topicId: topic.id,
      authorType: "expert",
      authorSlug: manager.slug,
      authorName: manager.name,
      authorRole: "manager",
      authorField: manager.field,
      authorColor: manager.color,
      kind: "opening",
      round: 0,
      replyToPostId: null,
      mentions: consultations.map((c) => c.slug),
      content: `Team objective: **${cleanObjective}**\n\n${orchestration.coordinationNotes}`,
      citations: [],
      createdAt: new Date(now + 10).toISOString(),
    });

    consultations.forEach((c, idx) => {
      this.db.createForumPost({
        id: crypto.randomUUID(),
        topicId: topic.id,
        authorType: "expert",
        authorSlug: c.slug,
        authorName: c.name,
        authorRole: "specialist",
        authorField: c.field,
        authorColor: c.color,
        kind: "position",
        round: 1,
        replyToPostId: null,
        mentions: [manager.slug],
        content: c.brief,
        citations: c.citations,
        createdAt: new Date(now + 20 + idx * 5).toISOString(),
      });
    });

    const refreshed = this.db.getForumTopic(topic.id) ?? topic;
    this.wsHub.broadcast({ type: "forum.topic_created", topic: refreshed });
    return refreshed;
  }

  saveConsensusToMemory(
    project: Project,
    topic: ForumTopic
  ): { savedExperts: string[] } {
    if (!topic.consensus) {
      throw new Error("This forum topic does not have an aligned decision yet.");
    }
    const dedupMarker = `[forum:${topic.id.slice(0, 8)}]`;
    const upsertForumMemory = (existingMemory: string, noteBody: string): string => {
      const normalized = existingMemory.replace(/\r\n/g, "\n");
      const escapedMarker = dedupMarker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const entry = `### ${new Date().toISOString().slice(0, 10)}\n${noteBody}`;
      // Omit "m" flag so "$" matches only end-of-string (not end of line 1), and use callback replacer so "$" in text is literal
      const existingBlockRx = new RegExp(
        `(^|\\n)### [^\\n]*\\nForum Alignment ${escapedMarker}:[\\s\\S]*?(?=\\n+### |\\s*$)`
      );
      if (existingBlockRx.test(normalized)) {
        return (
          normalized.replace(existingBlockRx, (_m, lead: string) => `${lead}${entry}`).trim() + "\n"
        );
      }
      return `${normalized.trimEnd()}\n\n${entry}\n`;
    };

    const lines = [
      `Forum Alignment ${dedupMarker}: ${topic.title}`,
      `Consensus: ${topic.consensus.summary}`,
      ...topic.consensus.decisions.map((d) => `- Decision: ${d}`),
      ...topic.consensus.tradeoffs.map((t) => `- Tradeoff: ${t}`),
      ...topic.consensus.actionItems.map((a) => `- Action (@${a.ownerSlug}): ${a.task}`),
    ];
    const note = lines.join("\n");

    const saved: string[] = [];
    const manager = this.store.getProjectManager(project);
    const updatedPmMemory = upsertForumMemory(manager.memory, note);
    if (updatedPmMemory.trim() !== manager.memory.trim()) {
      this.store.createOrUpdateExpert(project, {
        slug: manager.slug,
        name: manager.name,
        field: manager.field,
        summary: manager.summary,
        memory: updatedPmMemory,
      });
      saved.push(manager.name);
    }

    for (const p of topic.participants) {
      if (p.role === "manager") continue;
      const existing = this.store.getProjectExpert(project, p.slug);
      if (!existing) continue;
      const ownActions = topic.consensus.actionItems.filter((a) => a.ownerSlug === p.slug);
      const spNote = [
        `Forum Alignment ${dedupMarker}: ${topic.title}`,
        `Team Consensus: ${topic.consensus.summary}`,
        ...topic.consensus.decisions.map((d) => `- Decision: ${d}`),
        ...topic.consensus.tradeoffs.map((t) => `- Tradeoff: ${t}`),
        ...ownActions.map((a) => `- Your action item: ${a.task}`),
      ].join("\n");
      const updatedSpMemory = upsertForumMemory(existing.memory, spNote);
      if (updatedSpMemory.trim() !== existing.memory.trim()) {
        this.store.createOrUpdateExpert(project, {
          slug: existing.slug,
          name: existing.name,
          field: existing.field,
          summary: existing.summary,
          memory: updatedSpMemory,
        });
        saved.push(p.name);
      }
    }

    if (saved.length > 0) {
      this.wsHub.broadcast({ type: "experts.updated", projectId: project.id });
    }
    return { savedExperts: saved };
  }

  private broadcastPhase(
    projectId: string,
    topicId: string,
    phase: string,
    activeExperts?: string[]
  ): void {
    const run = this.activeRuns.get(topicId);
    if (run) run.phase = phase;
    this.wsHub.broadcast({
      type: "forum.status",
      projectId,
      topicId,
      isRunning: true,
      phase,
      activeExperts,
    });
  }

  private async runDiscussionPipeline(params: {
    project: Project;
    topic: ForumTopic;
    manager: ExpertDetail;
    specialists: ExpertDetail[];
    roomSpecialists?: ExpertDetail[];
    initialRounds: number;
    startingRound: number;
    focusGuidance?: string;
    provider?: AgentProvider;
    externalSignal?: AbortSignal;
    onPhase?: (phase: string, activeExperts?: string[]) => void;
    onPostSaved?: (post: ForumPost, topic: ForumTopic) => void;
  }): Promise<void> {
    const {
      project,
      topic,
      manager,
      specialists,
      roomSpecialists,
      initialRounds,
      startingRound,
      focusGuidance,
      externalSignal,
      onPhase,
      onPostSaved,
    } = params;
    const allRoomSpecialists =
      roomSpecialists && roomSpecialists.length > 0 ? roomSpecialists : specialists;
    const abort = new AbortController();
    const onExternalAbort = () => abort.abort();
    if (externalSignal) {
      if (externalSignal.aborted) abort.abort();
      else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    this.activeRuns.set(topic.id, { abort, phase: "Opening discussion" });

    const emitPhase = (phase: string, activeExperts?: string[]) => {
      this.broadcastPhase(project.id, topic.id, phase, activeExperts);
      onPhase?.(`Team Forum: ${phase}`, activeExperts);
    };

    const isActiveRun = () =>
      !abort.signal.aborted &&
      this.activeRuns.get(topic.id)?.abort === abort &&
      Boolean(this.db.getForumTopic(topic.id));

    try {
      let specialistFallbackCount = 0;
      let totalSpecialistPosts = 0;
      // Avoid a meaningless Round 2 rebuttal when only 1 specialist is in the room
      const effectiveRounds = specialists.length <= 1 ? Math.min(1, initialRounds) : initialRounds;

      for (let r = 0; r < effectiveRounds; r++) {
        if (!isActiveRun()) return;
        const currentRound = startingRound + r;
        const isRebuttal = currentRound > 1;
        const specialistNames = specialists.map((s) => s.name);

        if (specialists.length > 0) {
          emitPhase(
            isRebuttal
              ? `Round ${currentRound}: specialists cross-checking tradeoffs`
              : `Round ${currentRound}: ${specialistNames.join(", ")} posting positions`,
            specialistNames
          );

          const priorPosts = this.db.listForumPosts(topic.id);
          const transcript = formatTranscriptForPrompt(priorPosts);

          await runWithConcurrencyLimit(specialists, 6, async (sp) => {
            if (!isActiveRun()) return;
            const { post, usedFallback } = await this.generateSpecialistPost({
              provider: params.provider ?? this.provider,
              project,
              topic,
              manager,
              specialist: sp,
              allSpecialists: allRoomSpecialists,
              priorPosts,
              transcript,
              round: currentRound,
              isRebuttal,
              focusGuidance,
              signal: abort.signal,
            });
            if (!isActiveRun()) return;
            totalSpecialistPosts++;
            if (usedFallback) specialistFallbackCount++;
            const saved = this.db.createForumPost(post);
            this.wsHub.broadcast({
              type: "forum.post_created",
              projectId: project.id,
              topicId: topic.id,
              post: saved,
            });
            const updatedTopic = this.db.getForumTopic(topic.id);
            if (updatedTopic) {
              this.wsHub.broadcast({ type: "forum.topic_updated", topic: updatedTopic });
              onPostSaved?.(saved, updatedTopic);
            }
          });
        }
      }

      if (!isActiveRun()) return;

      // Final step: Project Manager synthesizes and locks in team alignment
      emitPhase(
        `${manager.name} synthesizing team alignment`,
        [manager.name]
      );

      const allPosts = this.db.listForumPosts(topic.id);
      const finalRound =
        specialists.length > 0 ? startingRound + effectiveRounds : startingRound + 1;
      const { post: decisionPost, consensus, usedFallback: pmFallback } =
        await this.generatePmAlignment({
          provider: params.provider ?? this.provider,
          project,
          topic,
          manager,
          specialists: allRoomSpecialists,
          allPosts,
          round: finalRound,
          signal: abort.signal,
        });

      if (!isActiveRun()) return;

      // Never mark a topic as aligned when PM synthesis fell back to offline error copy,
      // and never erase or demote an existing aligned consensus if a follow-up round degraded.
      const allDegraded =
        pmFallback || (totalSpecialistPosts > 0 && specialistFallbackCount === totalSpecialistPosts);
      const liveTopic = this.db.getForumTopic(topic.id);
      const hasPriorConsensus = Boolean(liveTopic?.consensus);
      const effectiveDecisionPost: ForumPost =
        allDegraded && hasPriorConsensus
          ? { ...decisionPost, kind: "concern" }
          : decisionPost;
      const savedDecision = this.db.createForumPost(effectiveDecisionPost);
      const finalizedTopic = this.db.updateForumTopic(topic.id, {
        status: allDegraded ? (hasPriorConsensus ? "aligned" : "open") : "aligned",
        consensus: allDegraded ? (liveTopic?.consensus ?? null) : consensus,
        isRunning: false,
      });

      this.wsHub.broadcast({
        type: "forum.post_created",
        projectId: project.id,
        topicId: topic.id,
        post: savedDecision,
      });
      if (finalizedTopic) {
        this.wsHub.broadcast({ type: "forum.topic_updated", topic: finalizedTopic });
        onPostSaved?.(savedDecision, finalizedTopic);
      }
      if (!allDegraded && this.handoffService) {
        void this.handoffService
          .syncProjectHandoff(project, { broadcast: true })
          .catch(() => undefined);
      }
      this.wsHub.broadcast({
        type: "forum.status",
        projectId: project.id,
        topicId: topic.id,
        isRunning: false,
      });
    } catch {
      if (this.activeRuns.get(topic.id)?.abort === abort) {
        const current = this.db.getForumTopic(topic.id);
        const fallback = current
          ? this.db.updateForumTopic(topic.id, {
              isRunning: false,
              status: current.consensus ? "aligned" : "open",
            })
          : null;
        if (fallback) {
          this.wsHub.broadcast({ type: "forum.topic_updated", topic: fallback });
        }
        this.wsHub.broadcast({
          type: "forum.status",
          projectId: project.id,
          topicId: topic.id,
          isRunning: false,
        });
      }
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
      if (this.activeRuns.get(topic.id)?.abort === abort) {
        this.activeRuns.delete(topic.id);
        // Ensure topic never remains stuck as isRunning=true when aborted cleanly between rounds
        const current = this.db.getForumTopic(topic.id);
        if (current && current.isRunning) {
          const cleared = this.db.updateForumTopic(topic.id, {
            isRunning: false,
            status: current.consensus ? "aligned" : "open",
          });
          if (cleared) {
            this.wsHub.broadcast({ type: "forum.topic_updated", topic: cleared });
          }
          this.wsHub.broadcast({
            type: "forum.status",
            projectId: project.id,
            topicId: topic.id,
            isRunning: false,
          });
        }
      }
    }
  }

  private async generateSpecialistPost(params: {
    provider: AgentProvider;
    project: Project;
    topic: ForumTopic;
    manager: ExpertDetail;
    specialist: ExpertDetail;
    allSpecialists: ExpertDetail[];
    priorPosts: ForumPost[];
    transcript: string;
    round: number;
    isRebuttal: boolean;
    focusGuidance?: string;
    signal?: AbortSignal;
  }): Promise<{ post: ForumPost; usedFallback: boolean }> {
    const {
      project,
      topic,
      manager,
      specialist,
      allSpecialists,
      priorPosts,
      transcript,
      round,
      isRebuttal,
      focusGuidance,
      signal,
    } = params;

    const knowledge = pullExpertKnowledge(
      this.db,
      project.id,
      specialist,
      `${topic.title} ${topic.prompt} ${focusGuidance ?? ""}`.trim()
    );

    const teammates = allSpecialists
      .filter((s) => s.slug !== specialist.slug)
      .map((s) => `- @${s.slug} (${s.name}, ${s.field})`)
      .join("\n");

    const knowledgeBlock = [
      expertGuidance(specialist.slug),
      `Playbook:\n${specialist.playbook.slice(0, 4800)}`,
      knowledge.matchedBodies.length > 0 &&
      (specialist.playbook.length > 4800 || knowledge.ftsHitsCount > 0)
        ? `Matched reference passages:\n${knowledge.matchedBodies.join("\n\n").slice(0, 2000)}`
        : "",
      knowledge.memorySnippet ? `Project memory:\n${knowledge.memorySnippet}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const taskCtx = this.buildTaskContextSnippet(topic.sourceThreadId);
    const scopeDesc = taskCtx.taskTitle
      ? `task "${taskCtx.taskTitle}" in project "${project.name}"`
      : `project "${project.name}"`;

    const instructions = isRebuttal
      ? [
          `You are ${specialist.name} (@${specialist.slug}), specialist in ${specialist.field}, participating in Round ${round} (cross-team alignment) of the Task Forum for ${scopeDesc}, led by ${manager.name} (@${manager.slug}).`,
          "Focus strictly on concrete engineering, UX, security, or QA aspects of THIS specific task. Read your teammates' posts above carefully, respond directly to a teammate's point or concern using their @slug, resolve cross-domain friction, and converge toward an actionable implementation decision.",
          focusGuidance ?? "",
          "Keep your post crisp (70 to 135 words). Choose the single best stance kind: `position`, `concern`, `refinement`, or `agreement`. Set `reply_to_slug` to the teammate slug you are primarily replying to (or empty string if addressing the whole room). Never use em dashes.",
        ]
      : [
          `You are ${specialist.name} (@${specialist.slug}), specialist in ${specialist.field}, posting your domain position in the Task Forum for ${scopeDesc}, led by ${manager.name} (@${manager.slug}).`,
          "Focus specifically on THIS task's concrete design, edge cases, interfaces, or implementation details (not generic project advice). Give a clear, opinionated recommendation from your specialty and flag 1 concrete tradeoff or handoff question for a teammate (tag them with @slug).",
          focusGuidance ?? "",
          "Keep your post crisp (75 to 145 words). Choose the best stance kind: `position` or `concern`. Never use em dashes.",
        ];

    const fullPrompt = [
      ...instructions.filter(Boolean),
      "",
      "Teammates in this task forum:",
      `- @${manager.slug} (${manager.name}, Team Lead)`,
      teammates,
      taskCtx.taskContext ? `\n=== ACTIVE TASK CONTEXT ===\n${taskCtx.taskContext}` : "",
      "",
      "=== YOUR KNOWLEDGE PACK ===",
      knowledgeBlock,
      "",
      "=== FORUM THREAD SO FAR ===",
      transcript,
    ]
      .filter((part) => part !== undefined)
      .join("\n");

    let kind: ForumPostKind = isRebuttal ? "refinement" : "position";
    let content = "";
    let replyToPostId: string | null = null;
    let usedFallback = false;

    try {
      const spModel =
        specialist.preferredModel ??
        (params.provider.id === "antigravity" ? "gemini-4-hydrogen-low" : undefined);
      const out = await params.provider.runStructuredPrompt<SpecialistPostSchemaOutput>({
        projectId: project.id,
        cwd: project.path,
        model: spModel,
        effort: specialist.preferredThoughtLevel ?? "low",
        timeoutMs: 50000,
        signal,
        jsonSchema: SPECIALIST_POST_SCHEMA,
        prompt: fullPrompt,
      });

      if (
        out.kind === "position" ||
        out.kind === "concern" ||
        out.kind === "refinement" ||
        out.kind === "agreement"
      ) {
        kind = out.kind;
      }
      content = sanitizeNoEmDash((out.content ?? "").trim());

      const targetSlug = (out.reply_to_slug ?? "").replace(/^@/, "").trim().toLowerCase();
      if (targetSlug && targetSlug !== specialist.slug) {
        for (let i = priorPosts.length - 1; i >= 0; i--) {
          if (priorPosts[i].authorSlug === targetSlug) {
            replyToPostId = priorPosts[i].id;
            break;
          }
        }
      }
    } catch {
      if (signal?.aborted) {
        throw new Error("Discussion stopped.");
      }
      usedFallback = true;
      const excerpt = knowledge.matchedBodies[0]?.slice(0, 340) || specialist.summary;
      content = sanitizeNoEmDash(
        `*[Offline grounded fallback]*\n\nFrom a **${specialist.field}** perspective: ${excerpt}\n\nFlagging @${manager.slug} to align these constraints with the rest of the team.`
      );
    }

    if (!content) {
      content = sanitizeNoEmDash(
        `Aligned with keeping ${specialist.field.toLowerCase()} standards strict for this decision. Handing back to @${manager.slug} to finalize.`
      );
    }

    const allParticipants = this.store.listProjectExperts(project);
    const mentions = Array.from(extractExplicitMentions(content, allParticipants)).filter(
      (slug) => slug !== specialist.slug
    );

    return {
      usedFallback,
      post: {
        id: crypto.randomUUID(),
        topicId: topic.id,
        authorType: "expert",
        authorSlug: specialist.slug,
        authorName: specialist.name,
        authorRole: "specialist",
        authorField: specialist.field,
        authorColor: specialist.color,
        kind,
        round,
        replyToPostId,
        mentions,
        content,
        citations: knowledge.citations,
        createdAt: new Date().toISOString(),
      },
    };
  }

  private buildTaskContextSnippet(sourceThreadId?: string | null): {
    taskTitle: string | null;
    taskContext: string;
  } {
    if (!sourceThreadId) return { taskTitle: null, taskContext: "" };
    const thread = this.db.getThread(sourceThreadId);
    if (!thread) return { taskTitle: null, taskContext: "" };
    const msgs = this.db
      .listMessages(sourceThreadId)
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim().length > 0)
      .slice(-6);
    const lines = [
      `Task title: ${thread.title}`,
      ...msgs.map(
        (m) =>
          `${m.role === "user" ? "User" : "Assistant"}: ${m.content.trim().slice(0, 420)}`
      ),
    ];
    return {
      taskTitle: thread.title,
      taskContext: lines.join("\n").slice(0, 2000),
    };
  }

  private async generatePmAlignment(params: {
    provider: AgentProvider;
    project: Project;
    topic: ForumTopic;
    manager: ExpertDetail;
    specialists: ExpertDetail[];
    allPosts: ForumPost[];
    round: number;
    signal?: AbortSignal;
  }): Promise<{ post: ForumPost; consensus: ForumConsensus; usedFallback: boolean }> {
    const { project, topic, manager, specialists, allPosts, round, signal } = params;
    const transcript = formatTranscriptForPrompt(allPosts);
    const slugToName = new Map<string, string>([[manager.slug, manager.name]]);
    for (const s of specialists) slugToName.set(s.slug, s.name);

    const taskCtx = this.buildTaskContextSnippet(topic.sourceThreadId);
    const scopeLabel = taskCtx.taskTitle
      ? `task "${taskCtx.taskTitle}" in project "${project.name}"`
      : `project "${project.name}"`;
    const pmKnowledge = [
      manager.playbook?.trim() ? `PM Playbook:\n${manager.playbook.trim().slice(0, 2000)}` : "",
      manager.memory?.trim() ? `PM Project Memory:\n${manager.memory.trim().slice(0, 2000)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const prompt = [
      `You are the ${manager.name} (@${manager.slug}) facilitating the Task Forum for ${scopeLabel}.`,
      "Read the full team discussion below and close this alignment round with a decisive, task-focused consensus that reconciles every specialist's tradeoffs into concrete next steps for implementing this task.",
      "Output strict JSON with:",
      "- post_content: 80 to 140 word closing note addressing teammates by @slug and locking in the agreed task plan",
      "- summary: crisp 1 to 2 sentence consensus statement",
      "- decisions: 2 to 4 concrete agreed task decisions",
      "- tradeoffs: 1 to 3 cross-domain tradeoffs explicitly resolved",
      "- action_items: 2 to 4 concrete implementation steps assigning an exact owner_slug from the team list",
      "Never use em dashes.",
      "",
      `Valid owner_slug values: ${Array.from(slugToName.keys()).join(", ")}`,
      pmKnowledge ? `\n=== PROJECT MANAGER GUIDANCE ===\n${pmKnowledge}` : "",
      taskCtx.taskContext ? `\n=== ACTIVE TASK CONTEXT ===\n${taskCtx.taskContext}` : "",
      "",
      "=== FULL FORUM DISCUSSION ===",
      transcript,
    ]
      .filter(Boolean)
      .join("\n");

    let postContent = "";
    let summary = "";
    let decisions: string[] = [];
    let tradeoffs: string[] = [];
    let actionItems: ForumActionItem[] = [];
    let usedFallback = false;

    try {
      const pmModel =
        manager.preferredModel ??
        (params.provider.id === "antigravity" ? "gemini-4-hydrogen-low" : undefined);
      const out = await params.provider.runStructuredPrompt<PmDecisionSchemaOutput>({
        projectId: project.id,
        cwd: project.path,
        model: pmModel,
        effort: manager.preferredThoughtLevel ?? "low",
        timeoutMs: 50000,
        signal,
        jsonSchema: PM_DECISION_SCHEMA,
        prompt,
      });

      postContent = sanitizeNoEmDash((out.post_content ?? "").trim());
      summary = sanitizeNoEmDash((out.summary ?? "").trim());
      decisions = (out.decisions ?? [])
        .map((d) => sanitizeNoEmDash(String(d).trim()))
        .filter(Boolean)
        .slice(0, 5);
      tradeoffs = (out.tradeoffs ?? [])
        .map((t) => sanitizeNoEmDash(String(t).trim()))
        .filter(Boolean)
        .slice(0, 4);
      actionItems = (out.action_items ?? [])
        .map((item) => {
          const cleanSlug = String(item.owner_slug ?? "").replace(/^@/, "").trim().toLowerCase();
          const ownerSlug = slugToName.has(cleanSlug) ? cleanSlug : manager.slug;
          return {
            ownerSlug,
            ownerName: slugToName.get(ownerSlug) ?? manager.name,
            task: sanitizeNoEmDash(String(item.task ?? "").trim()),
          };
        })
        .filter((item) => item.task.length > 0)
        .slice(0, 5);
      // Treat an empty structured response as degraded fallback instead of falsely locking "aligned"
      if (!postContent && !summary && decisions.length === 0) {
        usedFallback = true;
      }
    } catch {
      if (signal?.aborted) {
        throw new Error("Discussion stopped.");
      }
      usedFallback = true;
      const names = specialists.map((s) => s.name).join(", ") || "the team";
      summary = `Live AI provider synthesis was unavailable; collected playbook notes from ${names} for "${topic.title}". Re-run a round once a provider is connected.`;
      decisions = [
        `Review the grounded domain notes from ${names}.`,
        "Run another Forum round once your provider is signed in to lock in a live consensus.",
      ];
      tradeoffs = ["Live cross-domain synthesis deferred until an AI provider is connected."];
      actionItems = specialists.map((s) => ({
        ownerSlug: s.slug,
        ownerName: s.name,
        task: `Apply ${s.field.toLowerCase()} checks and sign off on handoffs.`,
      }));
      postContent = `*[Offline fallback]* Could not reach an active AI provider for live alignment synthesis. Click **Run another round** once signed in to finalize consensus with ${specialists.map((s) => "@" + s.slug).join(", ")}.`;
    }

    if (!summary) {
      summary = `Team aligned on "${topic.title}".`;
    }
    if (!postContent) {
      postContent = `Locking in team alignment: ${summary}`;
    }

    const consensus: ForumConsensus = {
      summary,
      decisions,
      tradeoffs,
      actionItems,
      alignedAt: new Date().toISOString(),
    };

    const allParticipants = this.store.listProjectExperts(project);
    const mentions = Array.from(extractExplicitMentions(postContent, allParticipants)).filter(
      (slug) => slug !== manager.slug
    );

    const post: ForumPost = {
      id: crypto.randomUUID(),
      topicId: topic.id,
      authorType: "expert",
      authorSlug: manager.slug,
      authorName: manager.name,
      authorRole: "manager",
      authorField: manager.field,
      authorColor: manager.color,
      kind: "decision",
      round,
      replyToPostId: null,
      mentions,
      content: postContent,
      citations: [],
      createdAt: new Date().toISOString(),
    };

    return { post, consensus, usedFallback };
  }
}

async function runWithConcurrencyLimit<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx]);
      }
    })
  );
}

function formatTranscriptForPrompt(posts: ForumPost[]): string {
  if (posts.length === 0) return "";
  // Always keep the opening brief (Post 0) even on long multi-round threads
  const selected =
    posts.length <= 14 ? posts : [posts[0], ...posts.slice(-13)];
  return selected
    .map(
      (p) =>
        `[Round ${p.round} | ${p.authorName} (@${p.authorSlug}) | ${p.kind.toUpperCase()}]\n${p.content}`
    )
    .join("\n\n---\n\n");
}

function sanitizeNoEmDash(text: string): string {
  return text.replace(/\s*\u2014\s*/g, ", ").replace(/\s*\u2013\s*/g, " - ");
}

export function formatAlignedForumContext(topics: ForumTopic[]): string {
  const valid = topics.filter((t) => t.consensus);
  if (valid.length === 0) return "";
  const lines: string[] = [
    "Aligned Team Forum Decisions (honor these agreed decisions across implementation and advice):",
  ];
  for (const t of valid) {
    if (!t.consensus) continue;
    lines.push(`- ${t.title}${t.pinned ? " [Pinned]" : ""}: ${t.consensus.summary}`);
    for (const d of t.consensus.decisions.slice(0, 3)) {
      lines.push(`  * Decision: ${d}`);
    }
    for (const tr of t.consensus.tradeoffs.slice(0, 2)) {
      lines.push(`  * Tradeoff: ${tr}`);
    }
    for (const act of t.consensus.actionItems.slice(0, 3)) {
      lines.push(`  * Action (@${act.ownerSlug}): ${act.task}`);
    }
  }
  return lines.join("\n");
}
