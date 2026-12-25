import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { HarnessDb } from "../../src/server/db.ts";
import { createThreadsRouter } from "../../src/server/routes/threads.ts";
import { createProjectsRouter } from "../../src/server/routes/projects.ts";

export function providers(offline) {
  return {
    activeProviderId: "antigravity",
    providers: ["antigravity", "codex"].map((id) => ({
      providerId: id,
      providerName: id === "codex" ? "Codex" : "Antigravity",
      installed: id === "codex",
      authenticated: !offline && id === "codex",
      acpConnected: !offline && id === "codex",
      models: [{ value: "mock", name: "Mock model" }],
      defaultModel: "mock",
      thoughtLevels: [],
      modes: [],
      commands: [],
      quotaGroups: [],
      authMethods: [],
    })),
  };
}
export async function fixture(client) {
  const dir = mkdtempSync(join(tmpdir(), "spruce-study-"));
  process.env.BLDY_DATA_DIR = dir;
  const db = new HarnessDb(),
    createdAt = new Date().toISOString();
  db.createProject({
    id: "proj",
    name: "Market",
    path: dir,
    folders: [dir],
    kind: "web",
    description: "",
    isGitRepo: true,
    gitBranch: "main",
    storeExpertsInRepo: false,
    createdAt,
    updatedAt: createdAt,
  });
  for (const n of [0, 12, 120, 1000]) {
    const id = n ? "t" + n : "other";
    db.createThread({
      id,
      projectId: "proj",
      title: n ? "Review payments " + n : "Other topic",
      providerId: "codex",
      providerSessionId: null,
      model: null,
      thoughtLevel: null,
      mode: "default",
      consultationDepth: "off",
      expertsOnly: false,
      isRunning: false,
      hasUnread: false,
      createdAt,
      updatedAt: createdAt,
    });
    for (let i = 0; i < n; i++) {
      const content =
        i === n - 1
          ? "Checks passed. The payment sandbox still needs a test."
          : i === 2
            ? "The reference number is ORCHID-417."
            : i % 2
              ? "Reviewed the checkout flow for item " + i + ". No duplicate payment was recorded."
              : "Verify the receipt for order " + i + ".";
      db.createMessage({
        id: id + "-" + i,
        threadId: id,
        role: i % 2 ? "assistant" : "user",
        content,
        thoughts: "",
        attachments: [],
        orchestration: null,
        consultations: [],
        toolCalls: [],
        usage: null,
        status: "done",
        createdAt: new Date(Date.now() - 2000000 + i * 1000).toISOString(),
      });
    }
  }
  const app = express();
  app.use(express.json());
  app.get("/api/projects", (_, res) => res.json(db.listProjects()));
  app.get("/api/projects/proj/changes", (_, res) =>
    res.json({
      isGitRepo: true,
      branch: "main",
      changes: [{ path: "checkout.tsx", status: "modified", staged: false, diff: "" }],
    }),
  );
  app.all("/api/settings/app", (req, res) => res.json({ ...(req.body ?? {}), onboardingComplete: true }));
  app.get("/api/automations", (_, res) => res.json({ tasks: [], runs: [] }));
  app.get("/api/projects/proj/forum/topics", (_, res) => res.json([]));
  app.get("/api/voice/status", (_, res) => res.json({ available: false }));
  // Permit only fixture reads. In particular, never connect a real provider or run a tool.
  app.use("/api", (req, res, next) => {
    if (
      req.method === "GET" &&
      /^\/(projects\/proj\/threads|threads\/(other|t12|t120|t1000)(\/messages)?|search)$/.test(req.path)
    )
      return next();
    res.status(404).json({ error: "Outside the study fixture" });
  });
  app.use("/api", createThreadsRouter({ db, wsHub: { listPendingPermissions: () => [], broadcast() {} } }));
  app.use(
    "/api",
    createProjectsRouter({ db, providers: { has: (id) => ["codex", "antigravity"].includes(id) } }),
  );
  app.use(express.static(client));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    origin: "http://127.0.0.1:" + server.address().port,
    close() {
      server.close();
      server.closeAllConnections();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
