import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import express from "express";
import { HarnessDb } from "../src/server/db.js";
import { createThreadsRouter } from "../src/server/routes/threads.js";
import { CodexProvider } from "../src/server/providers/codex.js";
import { AntigravityProvider } from "../src/server/providers/antigravity.js";
import { ProviderRegistry } from "../src/server/providers/registry.js";
import { generateAiThreadTitle } from "../src/server/threadTitleService.js";
import { generateAiTurnSteps } from "../src/server/turnPlanService.js";
import type {
  AgentProvider,
  ProviderTurnInput,
  ProviderPromptCallbacks,
} from "../src/server/providers/types.js";
import type { Project } from "../src/shared/types.js";

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test("title and checklist errors never disclose content to a second signed-in provider", async () => {
  const fail = async () => {
    throw new Error("offline");
  };
  const status = { authenticated: true, acpConnected: true, models: [] };
  let secondary = 0;
  const provider = {
    id: "first",
    getCachedStatus: () => status,
    runHeadlessPrompt: fail,
  } as unknown as AgentProvider;
  const other = {
    ...provider,
    id: "other",
    getCachedStatus() {
      secondary++;
      return status;
    },
    async runHeadlessPrompt() {
      secondary++;
      return { text: "wrong provider" };
    },
  } as AgentProvider;
  const providers = new ProviderRegistry({ getSetting: () => null } as never, [provider, other]);
  const params = {
    provider,
    providers,
    project: { name: "Private project", path: "." } as Project,
    prompt: "Implement the private checkout",
    attachments: [{ name: "private.png" }] as never[],
  };
  assert.equal((await generateAiThreadTitle(params)).source, "fallback");
  assert.equal(await generateAiTurnSteps(params), null);
  await assert.rejects(providers.pickAuthenticatedProvider("unknown"));
  assert.throws(() => providers.get("unknown"), /unavailable/);
  assert.equal(secondary, 0);
});

test("abort while startup RPCs are outstanding never sends a provider prompt", async () => {
  for (const delayed of [
    "connect",
    "thread/resume",
    "thread/start",
    "session/load",
    "session/new",
    "model",
    "thought_level",
    "mode",
  ]) {
    const cancel = new AbortController();
    const calls: string[] = [];
    const codex = delayed === "connect" || delayed.startsWith("thread/");
    const provider = codex ? new CodexProvider() : new AntigravityProvider();
    const invoke = async (method: string, params?: { configId?: string }) => {
      calls.push(params?.configId ?? method);
      if (calls.at(-1) === delayed) cancel.abort();
      if (method === "turn/start" || method === "session/prompt") throw new Error("unexpected dispatch");
      return { thread: { id: "codex-thread" }, sessionId: "agy-session" };
    };
    Object.assign(provider, {
      ensureServer: () => invoke("connect"),
      ensureAcpConnected: () => invoke("connect"),
      rpcCall: invoke,
      rpcCallWithInactivityTimeout: invoke,
    });
    await assert.rejects(
      provider.runTurn(
        {
          threadId: "t",
          cwd: ".",
          prompt: "private",
          model: "test",
          thoughtLevel: "low",
          mode: "default",
          sessionId: /resume|load/.test(delayed) ? "old" : null,
          signal: cancel.signal,
        },
        {}
      ),
      { name: "AbortError" }
    );
    assert.equal(calls.at(-1), delayed);
  }
});

test("Antigravity refuses to prompt if a narrower mode cannot be applied", async () => {
  const provider = new AntigravityProvider();
  let prompted = false;
  Object.assign(provider, {
    ensureAcpConnected: async () => {},
    rpcCall: async (method: string) => {
      if (method === "session/set_config_option") throw new Error("mode unavailable");
      return { sessionId: "old" };
    },
    rpcCallWithInactivityTimeout: async () => {
      prompted = true;
      return {};
    },
  });
  await assert.rejects(
    provider.runTurn({ threadId: "t", cwd: ".", prompt: "private", mode: "plan" }, {}),
    /mode unavailable/
  );
  assert.equal(prompted, false);
});

async function fixture(t: TestContext, options: { waitHandoff?: boolean; waitCheckpoint?: boolean } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "stop-route-"));
  const originalData = process.env.BLDY_DATA_DIR;
  const originalPath = process.env.PATH;
  process.env.BLDY_DATA_DIR = folder;
  const checkpoint = join(folder, "checkpoint");
  const releaseGit = join(folder, "release");
  if (options.waitCheckpoint) {
    // Hold only the async checkpoint's Git probe. No real checkout or provider is required.
    writeFileSync(
      join(folder, "git"),
      [
        "#!/bin/sh",
        'if [ "$1 $2 $3" = "rev-parse --verify HEAD" ]; then',
        "  touch checkpoint",
        "  while [ ! -e release ]; do sleep 0.01; done",
        // identify() probes these in parallel. Only the held HEAD probe may fail.
        'elif [ "$1 $2" = "rev-parse --abbrev-ref" ]; then',
        "  echo main; exit 0",
        'elif [ "$1 $2" = "rev-parse --show-toplevel" ] || [ "$1 $2" = "rev-parse --absolute-git-dir" ]; then',
        "  pwd; exit 0",
        "fi",
        "exit 1",
      ].join("\n"),
      { mode: 0o755 }
    );
    process.env.PATH = folder + ":" + originalPath;
  }
  const db = new HarnessDb();
  const now = new Date().toISOString();
  db.createProject({
    id: "p",
    path: folder,
    name: "Test",
    folders: [folder],
    kind: "web",
    description: "",
    isGitRepo: false,
    gitBranch: null,
    storeExpertsInRepo: false,
    createdAt: now,
    updatedAt: now,
  });
  db.createThread({
    id: "t",
    projectId: "p",
    title: "Test",
    providerId: "codex",
    providerSessionId: null,
    model: null,
    thoughtLevel: null,
    mode: "default",
    consultationDepth: "off",
    expertsOnly: false,
    isRunning: false,
    hasUnread: false,
    createdAt: now,
    updatedAt: now,
  });
  const handoff = gate();
  const finish = gate();
  const steering = gate();
  const inputs: ProviderTurnInput[] = [];
  let permissionHandler: ProviderPromptCallbacks["onPermissionRequest"];
  let steeringStarted = false;
  let handoffStarted = false;
  const provider = {
    id: "codex",
    name: "Mock",
    getCachedStatus: () => ({ authenticated: false }),
    async cancelTurn() {},
    async steerTurn() {
      steeringStarted = true;
      await steering.promise;
      return false;
    },
    async runTurn(input: ProviderTurnInput, callbacks: ProviderPromptCallbacks) {
      inputs.push(input);
      permissionHandler = callbacks.onPermissionRequest;
      callbacks.onSessionId?.("cancelled-session");
      callbacks.onTextDelta?.("before");
      callbacks.onToolCall?.({
        toolCallId: "check",
        kind: "execute",
        title: "npm test",
        status: "in_progress",
      });
      await finish.promise;
      callbacks.onTextDelta?.("after");
      return {
        sessionId: "stale",
        text: "stale",
        thoughts: "",
        toolCalls: [],
        usage: null,
        stopReason: "end_turn",
      };
    },
  };
  const app = express();
  app.use(express.json());
  app.use(
    createThreadsRouter({
      db,
      expertStore: { listProjectExperts: () => [] },
      forumEngine: {},
      providers: { get: () => provider, has: () => true },
      wsHub: { broadcast() {}, cancelThreadPermissions() {} },
      handoffService: {
        async buildHandoffPromptContext() {
          handoffStarted = true;
          if (options.waitHandoff) await handoff.promise;
          return "";
        },
        async syncProjectHandoff() {},
      },
    } as never)
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const post = async (suffix: string, content?: string, clientTurnId?: string) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/threads/t/${suffix}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, clientTurnId }),
    });
    return { status: response.status, body: await response.json() };
  };
  function release() {
    handoff.release();
    finish.release();
    steering.release();
    if (options.waitCheckpoint) writeFileSync(releaseGit, "");
  }
  t.after(async () => {
    release();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    if (originalData == null) delete process.env.BLDY_DATA_DIR;
    else process.env.BLDY_DATA_DIR = originalData;
    process.env.PATH = originalPath;
    rmSync(folder, { recursive: true, force: true });
  });
  return {
    post,
    db,
    inputs,
    release,
    resumeHandoff: handoff.release,
    permission: () => permissionHandler,
    inHandoff: () => handoffStarted,
    inCheckpoint: () => existsSync(checkpoint),
    inSteering: () => steeringStarted,
  };
}

for (const stage of ["handoff", "checkpoint", "tool", "send-now"]) {
  test(`Stop during ${stage} keeps late completions and queued commands out of dispatch`, async (t) => {
    const ctx = await fixture(t, {
      waitHandoff: stage === "handoff",
      waitCheckpoint: stage === "checkpoint",
    });
    const first = await ctx.post("messages", "Hello");
    assert.equal(first.status, 202);
    const beforeDispatch = stage === "handoff" || stage === "checkpoint";
    await t.waitFor(
      () =>
        assert.ok(
          stage === "handoff"
            ? ctx.inHandoff()
            : stage === "checkpoint"
              ? ctx.inCheckpoint()
              : ctx.inputs.length === 1
        ),
      { timeout: 2500, interval: 10 }
    );
    const queued = await ctx.post("messages", "Queued");
    assert.ok(queued.body.queued);
    const send = stage === "send-now" ? ctx.post(`queue/${queued.body.queuedCommand.id}/send-now`) : null;
    if (send) await t.waitFor(() => assert.ok(ctx.inSteering()));
    assert.equal((await ctx.post("stop")).status, 200);
    ctx.release();
    if (send) assert.equal((await send).status, 409);
    await wait(80);
    assert.equal(ctx.inputs.length, beforeDispatch ? 0 : 1);
    if (!beforeDispatch) assert.equal(ctx.inputs[0].signal?.aborted, true);
    const assistant = ctx.db.getMessage(first.body.assistantMessage.id)!;
    assert.equal(assistant.status, "cancelled");
    assert.equal(assistant.content, beforeDispatch ? "" : "before");
    assert.equal(ctx.db.getThread("t")?.isRunning, false);
    assert.equal(ctx.db.getThread("t")?.providerSessionId, null);
    assert.equal(ctx.db.listQueuedCommands("t").length, 1);
  });
}

test("a narrowed permission set applies before dispatch, and late approvals after Stop are rejected", async (t) => {
  const ctx = await fixture(t, { waitHandoff: true });
  ctx.db.updateThread("t", { mode: "bypass" });
  const sent = await ctx.post("messages", "Hello");
  assert.equal(sent.status, 202);
  await t.waitFor(() => assert.ok(ctx.inHandoff()));
  ctx.db.updateThread("t", { mode: "default" });
  ctx.resumeHandoff();
  await t.waitFor(() => assert.equal(ctx.inputs.length, 1));
  assert.equal(ctx.inputs[0].mode, "default");
  assert.equal((await ctx.post("stop")).status, 200);
  assert.equal(
    await ctx.permission()!({
      threadId: "t",
      requestId: "late",
      toolCallId: "check",
      title: "Run test",
      kind: "execute",
      options: [{ kind: "allow_once", optionId: "yes", name: "Yes" }],
      createdAt: new Date().toISOString(),
    }),
    null
  );
  ctx.release();
  await wait(20);
});

test("replaying an acknowledged send while streaming never steers, queues or executes twice", async (t) => {
  const ctx = await fixture(t);
  const key = crypto.randomUUID();
  const first = await ctx.post("messages", "Hello", key);
  assert.equal(first.status, 202);
  assert.equal(first.body.userMessage.id, key);
  await t.waitFor(() => assert.equal(ctx.inputs.length, 1), { timeout: 2500 });
  const replay = await ctx.post("messages", "Hello", key);
  assert.equal(replay.body.assistantMessage.id, first.body.assistantMessage.id);
  assert.equal(ctx.db.listMessages("t").length, 2);
  assert.equal(ctx.db.listQueuedCommands("t").length, 0);
  assert.equal(ctx.inputs.length, 1);
  assert.equal((await ctx.post("stop")).status, 200);
  ctx.release();
  await wait(30);
});

test("project allowlist is checked on dispatch for chats, QA, planning and steering", async (t) => {
  const ctx = await fixture(t);
  const calls: string[] = [];
  const provider = {
    id: "codex",
    name: "Codex",
    async runHeadlessPrompt() {
      calls.push("helper");
      return { text: "result", usage: null };
    },
    async runStructuredPrompt() {
      calls.push("expert");
    },
    async runTurn() {
      calls.push("turn");
    },
    async steerTurn() {
      calls.push("steer");
    },
  } as unknown as AgentProvider;
  const registry = new ProviderRegistry(ctx.db, [provider]);
  const guarded = registry.get("codex");
  const task = { projectId: "p", cwd: ".", prompt: "private" };
  await guarded.runHeadlessPrompt(task);
  ctx.db.updateProject("p", { allowedProviderIds: [] });
  assert.deepEqual(ctx.db.getProject("p")?.allowedProviderIds, []);
  assert.equal((await ctx.post("messages", "private")).status, 403);
  await assert.rejects(guarded.runHeadlessPrompt(task), /unavailable/);
  await assert.rejects(guarded.runStructuredPrompt({ ...task, jsonSchema: {} }), /unavailable/);
  await assert.rejects(guarded.runTurn({ ...task, threadId: "qa:test" }, {}), /unavailable/);
  await assert.rejects(guarded.steerTurn("t", "private"), /unavailable/);
  assert.deepEqual(calls, ["helper"]);
  ctx.db.updateProject("p", { allowedProviderIds: ["codex"] });
  await guarded.runHeadlessPrompt(task);
  assert.deepEqual(calls, ["helper", "helper"]);
});

for (const kind of ["manual", "automatic"]) {
  test(`${kind} compaction keeps the original transcript and passes the summary to the next turn`, async (t) => {
    const ctx = await fixture(t);
    for (let i = 0; i < 10; i++) {
      ctx.db.createMessage({
        id: "prior" + i,
        threadId: "t",
        role: i % 2 ? "assistant" : "user",
        content: i === 7 ? "Keep payment disabled until verified." : "Line " + i,
        thoughts: "",
        attachments: [],
        orchestration: null,
        consultations: [],
        toolCalls: [],
        status: "done",
        createdAt: new Date(Date.now() - 5000 + i).toISOString(),
        usage:
          i === 9 && kind === "automatic"
            ? {
                inputTokens: 5000000,
                outputTokens: 0,
                thoughtTokens: 0,
                cachedReadTokens: 0,
                totalTokens: 5000000,
              }
            : null,
      });
    }
    const original = ctx.db.listMessages("t");
    if (kind === "manual") {
      const response = await ctx.post("compact");
      assert.equal(response.status, 200);
      assert.equal(response.body.messages.length, 10);
      assert.equal(response.body.messages[7].contextSummary.covered, 8);
    }
    assert.equal((await ctx.post("messages", "Hello")).status, 202);
    await t.waitFor(() => assert.equal(ctx.inputs.length, 1), { timeout: 2500 });
    assert.deepEqual(ctx.db.listMessages("t").slice(0, 10), original);
    assert.match(ctx.inputs[0].systemPromptAppend!, /Compacted Conversation Context/);
    assert.match(ctx.inputs[0].systemPromptAppend!, /Keep payment disabled/);
    assert.equal(ctx.db.listContextMessages("t").length, kind === "manual" ? 5 : 3);
    await ctx.post("stop");
    ctx.release();
    await wait(30);
  });
}

test("revoking provider access leaves queued work intact on automatic drain and Send now", async (t) => {
  const ctx = await fixture(t);
  await ctx.post("messages", "Hello");
  await t.waitFor(() => assert.equal(ctx.inputs.length, 1), { timeout: 2500 });
  const queued = await ctx.post("messages", "private");
  const id = queued.body.queuedCommand.id;
  ctx.db.updateProject("p", { allowedProviderIds: [] });
  ctx.release();
  await t.waitFor(() => assert.equal(ctx.db.getThread("t")?.isRunning, false), { timeout: 2500 });
  assert.equal((await ctx.post(`queue/${id}/send-now`)).status, 409);
  assert.equal(ctx.inputs.length, 1);
  assert.equal(ctx.db.listQueuedCommands("t")[0]?.id, id);
});
