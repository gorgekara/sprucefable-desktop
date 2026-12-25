import { Router } from "express";
import type { ForumDiscussionDepth, ForumTopicStatus } from "../../shared/types.js";
import type { HarnessDb } from "../db.js";
import type { ForumEngine } from "../experts/forumEngine.js";
import type { WsHub } from "../wsHub.js";

export function createForumRouter(deps: {
  db: HarnessDb;
  forumEngine: ForumEngine;
  wsHub: WsHub;
}): Router {
  const router = Router();
  const { db, forumEngine, wsHub } = deps;

  router.get("/projects/:projectId/forum/topics", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    const topics = db.listForumTopics(project.id);
    res.json(topics);
  });

  router.post("/projects/:projectId/forum/topics", (req, res) => {
    const project = db.getProject(req.params.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }

    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    if (!prompt) {
      res.status(400).json({ error: "Discussion prompt or question is required." });
      return;
    }

    const title = typeof req.body?.title === "string" ? req.body.title.trim() : undefined;
    const depth: ForumDiscussionDepth = req.body?.depth === "quick" ? "quick" : "full";
    const participantSlugs = Array.isArray(req.body?.participantSlugs)
      ? (req.body.participantSlugs as unknown[]).map((s) => String(s)).filter(Boolean)
      : undefined;
    const sourceThreadId =
      typeof req.body?.sourceThreadId === "string" && req.body.sourceThreadId.trim()
        ? req.body.sourceThreadId.trim()
        : null;

    const result = forumEngine.startTopicDiscussion(project, {
      title,
      prompt,
      depth,
      participantSlugs,
      sourceThreadId,
    });
    res.status(202).json(result);
  });

  router.get("/forum/topics/:topicId", (req, res) => {
    const topic = db.getForumTopic(req.params.topicId);
    if (!topic) {
      res.status(404).json({ error: "Forum topic not found." });
      return;
    }
    const posts = db.listForumPosts(topic.id);
    const live = forumEngine.getLiveState(topic.id);
    res.json({
      topic,
      posts,
      isRunning: live.isRunning || topic.isRunning,
      livePhase: live.phase,
    });
  });

  router.patch("/forum/topics/:topicId", (req, res) => {
    const rawTitle = typeof req.body?.title === "string" ? req.body.title.trim() : undefined;
    const updated = db.updateForumTopic(req.params.topicId, {
      title: rawTitle ? rawTitle : undefined,
      pinned: typeof req.body?.pinned === "boolean" ? req.body.pinned : undefined,
      status:
        req.body?.status === "discussing" ||
        req.body?.status === "aligned" ||
        req.body?.status === "open"
          ? (req.body.status as ForumTopicStatus)
          : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: "Forum topic not found." });
      return;
    }
    wsHub.broadcast({ type: "forum.topic_updated", topic: updated });
    res.json(updated);
  });

  router.delete("/forum/topics/:topicId", (req, res) => {
    const existing = db.getForumTopic(req.params.topicId);
    if (!existing) {
      res.status(404).json({ error: "Forum topic not found." });
      return;
    }
    forumEngine.stopTopic(existing.id);
    db.deleteForumTopic(existing.id);
    wsHub.broadcast({
      type: "forum.topic_deleted",
      projectId: existing.projectId,
      topicId: existing.id,
    });
    res.json({ ok: true });
  });

  router.post("/forum/topics/:topicId/posts", (req, res) => {
    const topic = db.getForumTopic(req.params.topicId);
    if (!topic) {
      res.status(404).json({ error: "Forum topic not found." });
      return;
    }
    const project = db.getProject(topic.projectId);
    if (!project) {
      res.status(404).json({ error: "Parent project not found." });
      return;
    }
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (!content) {
      res.status(400).json({ error: "Post content is required." });
      return;
    }
    const result = forumEngine.postUserReplyAndDiscuss(project, topic, content);
    res.status(202).json(result);
  });

  router.post("/forum/topics/:topicId/continue", (req, res) => {
    const topic = db.getForumTopic(req.params.topicId);
    if (!topic) {
      res.status(404).json({ error: "Forum topic not found." });
      return;
    }
    const project = db.getProject(topic.projectId);
    if (!project) {
      res.status(404).json({ error: "Parent project not found." });
      return;
    }
    const updated = forumEngine.runAdditionalRound(project, topic);
    res.status(202).json({ topic: updated });
  });

  router.post("/forum/topics/:topicId/stop", (req, res) => {
    const ok = forumEngine.stopTopic(req.params.topicId);
    if (!ok) {
      res.status(404).json({ error: "Forum topic not found." });
      return;
    }
    res.json({ ok: true });
  });

  router.post("/forum/topics/:topicId/save-memory", (req, res) => {
    const topic = db.getForumTopic(req.params.topicId);
    if (!topic) {
      res.status(404).json({ error: "Forum topic not found." });
      return;
    }
    const project = db.getProject(topic.projectId);
    if (!project) {
      res.status(404).json({ error: "Parent project not found." });
      return;
    }
    try {
      const result = forumEngine.saveConsensusToMemory(project, topic);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Could not save alignment to memory.",
      });
    }
  });

  return router;
}
