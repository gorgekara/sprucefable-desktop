import { Router } from "express";
import type { AutomationService } from "../automationService.js";
import { buildUsageAnalytics } from "../analyticsService.js";
import type { HarnessDb } from "../db.js";
import type { ProviderRegistry } from "../providers/registry.js";

export interface MenuBarThreadItem {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  providerId: string;
  model: string | null;
  isRunning: boolean;
  hasUnread: boolean;
  pinned: boolean;
  updatedAt: string;
}

export function createMenuBarRouter(deps: {
  db: HarnessDb;
  providers: ProviderRegistry;
  automationService: AutomationService;
  port: number;
}): Router {
  const router = Router();
  const { db, providers, automationService, port } = deps;

  let cachedAnalyticsAt = 0;
  let cachedTzOffset = 0;
  let cachedToday: ReturnType<typeof buildUsageAnalytics> | null = null;
  let cachedWeek: ReturnType<typeof buildUsageAnalytics> | null = null;

  router.get("/menubar/summary", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
      const rawTz = Number(req.query.tzOffsetMin ?? 0);
      const tzOffsetMin = Number.isFinite(rawTz) ? rawTz : 0;

      // Keep analytics snappy across frequent background polls (5s TTL unless forceRefresh)
      const now = Date.now();
      if (
        forceRefresh ||
        !cachedToday ||
        !cachedWeek ||
        cachedTzOffset !== tzOffsetMin ||
        now - cachedAnalyticsAt > 5000
      ) {
        cachedToday = buildUsageAnalytics(db, {
          range: "24h",
          projectId: null,
          includeArchived: false,
          tzOffsetMin,
        });
        cachedWeek = buildUsageAnalytics(db, {
          range: "7d",
          projectId: null,
          includeArchived: false,
          tzOffsetMin,
        });
        cachedTzOffset = tzOffsetMin;
        cachedAnalyticsAt = now;
      }

      // Fetch provider statuses & live quotas with a bounded timeout so the popover always opens instantly
      const providerStatuses = await Promise.race([
        providers.getAllStatuses({ forceRefresh }),
        new Promise<Awaited<ReturnType<ProviderRegistry["getAllStatuses"]>>>((resolve) =>
          setTimeout(() => {
            void providers.getAllStatuses({ forceRefresh: false }).then(resolve).catch(() => resolve([]));
          }, forceRefresh ? 3500 : 1200)
        ),
      ]);

      const projects = db.listProjects(false);
      const projectNameById = new Map<string, string>();
      for (const p of projects) {
        projectNameById.set(p.id, p.name);
      }

      const allThreads = db
        .listThreads(undefined, false)
        .filter((t) => !t.isSubagent && projectNameById.has(t.projectId));

      const toItem = (t: (typeof allThreads)[number]): MenuBarThreadItem => ({
        id: t.id,
        projectId: t.projectId,
        projectName: projectNameById.get(t.projectId) ?? "Workspace",
        title: t.title || "Untitled thread",
        providerId: t.providerId,
        model: t.model ?? null,
        isRunning: Boolean(t.isRunning),
        hasUnread: Boolean(t.hasUnread),
        pinned: Boolean(t.pinned),
        updatedAt: t.updatedAt,
      });

      const byUpdatedDesc = (a: MenuBarThreadItem, b: MenuBarThreadItem) =>
        b.updatedAt.localeCompare(a.updatedAt);

      const runningThreads = allThreads
        .filter((t) => t.isRunning)
        .map(toItem)
        .sort(byUpdatedDesc)
        .slice(0, 6);

      const pinnedThreads = allThreads
        .filter((t) => t.pinned)
        .map(toItem)
        .sort((a, b) => {
          if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
          if (a.hasUnread !== b.hasUnread) return a.hasUnread ? -1 : 1;
          return byUpdatedDesc(a, b);
        })
        .slice(0, 8);

      const recentThreads = allThreads
        .map(toItem)
        .sort((a, b) => {
          if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
          return byUpdatedDesc(a, b);
        })
        .slice(0, 8);

      const unreadCount = allThreads.filter((t) => t.hasUnread && !t.isMuted).length;

      const autoSnap = automationService.getSnapshot(undefined, 40);
      const taskById = new Map(autoSnap.tasks.map((task) => [task.id, task]));
      const runningAutomations = autoSnap.runs
        .filter((r) => r.status === "running" || r.status === "queued")
        .slice(0, 4)
        .map((r) => {
          const task = r.taskId ? taskById.get(r.taskId) : undefined;
          return {
            runId: r.id,
            taskId: r.taskId ?? "",
            taskName: task?.name ?? "Background task",
            projectId: r.projectId,
            projectName: projectNameById.get(r.projectId) ?? "Workspace",
            threadId: r.threadId ?? null,
            status: r.status,
            startedAt: r.startedAt,
          };
        });
      const scheduledAutomationsCount = autoSnap.tasks.filter((t) => t.enabled).length;

      res.json({
        generatedAt: new Date().toISOString(),
        serverPort: port,
        standalone: process.env.SPRUCEFABLE_STANDALONE === "1",
        activeProviderId: providers.getDefaultId(),
        activeProjectsCount: projects.length,
        unreadCount,
        providers: providerStatuses.map((p) => ({
          providerId: p.providerId,
          providerName: p.providerName,
          installed: Boolean(p.installed),
          authenticated: Boolean(p.authenticated),
          accountEmail: p.accountSummary ?? null,
          planName: p.tierName ?? null,
          quotaGroups: (p.quotaGroups ?? []).map((g) => ({
            name: g.name,
            buckets: (g.buckets ?? []).map((b) => ({
              id: b.id,
              name: b.name,
              window: b.window,
              remainingFraction:
                typeof b.remainingFraction === "number" && Number.isFinite(b.remainingFraction)
                  ? Math.max(0, Math.min(1, b.remainingFraction))
                  : 0,
              resetTime: b.resetTime ?? null,
            })),
          })),
        })),
        usage: {
          today: {
            totalTokens: cachedToday.overview.totalTokens,
            cachedReadTokens: cachedToday.overview.cachedReadTokens,
            cacheHitRatePct: cachedToday.overview.cacheHitRatePct,
            estimatedApiValueUsd: cachedToday.overview.estimatedApiValueUsd,
            estimatedCacheSavingsUsd: cachedToday.overview.estimatedCacheSavingsUsd,
            assistantTurns: cachedToday.overview.assistantTurns,
            totalToolCalls: cachedToday.overview.totalToolCalls,
            currentStreakDays: cachedToday.overview.currentStreakDays,
          },
          week: {
            totalTokens: cachedWeek.overview.totalTokens,
            cachedReadTokens: cachedWeek.overview.cachedReadTokens,
            cacheHitRatePct: cachedWeek.overview.cacheHitRatePct,
            estimatedApiValueUsd: cachedWeek.overview.estimatedApiValueUsd,
            estimatedCacheSavingsUsd: cachedWeek.overview.estimatedCacheSavingsUsd,
            assistantTurns: cachedWeek.overview.assistantTurns,
            dailyPoints: cachedWeek.timeseries.slice(-7).map((pt) => ({
              label: pt.label,
              totalTokens: pt.totalTokens,
              turns: pt.turns,
            })),
          },
        },
        runningThreads,
        pinnedThreads,
        recentThreads,
        runningAutomations,
        scheduledAutomationsCount,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Could not load menu bar summary.",
      });
    }
  });

  return router;
}
