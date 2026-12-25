import { Router } from "express";
import type { AnalyticsRange } from "../../shared/types.js";
import { buildUsageAnalytics } from "../analyticsService.js";
import type { HarnessDb } from "../db.js";

export function createAnalyticsRouter(deps: { db: HarnessDb }): Router {
  const router = Router();

  router.get("/analytics", (req, res) => {
    try {
      const rawRange = String(req.query.range ?? "30d");
      const range: AnalyticsRange =
        rawRange === "24h" ||
        rawRange === "7d" ||
        rawRange === "30d" ||
        rawRange === "90d" ||
        rawRange === "all"
          ? rawRange
          : "30d";
      const projectId =
        typeof req.query.projectId === "string" && req.query.projectId.trim()
          ? req.query.projectId.trim()
          : null;
      const includeArchived =
        req.query.includeArchived === "1" || req.query.includeArchived === "true";
      const rawTz = Number(req.query.tzOffsetMin ?? 0);
      const tzOffsetMin = Number.isFinite(rawTz) ? rawTz : 0;

      const data = buildUsageAnalytics(deps.db, {
        range,
        projectId,
        includeArchived,
        tzOffsetMin,
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Could not compute usage analytics.",
      });
    }
  });

  return router;
}
