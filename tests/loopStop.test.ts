import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { createThreadsRouter } from "../src/server/routes/threads";
import { threadLoops } from "../src/server/threadLoops";

test("the Stop loop endpoint scopes cancellation to both the thread and loop", async t => {
  const app = express();
  app.use("/api", createThreadsRouter({} as Parameters<typeof createThreadsRouter>[0]));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const cancel = t.mock.fn();
  threadLoops.start({
    threadId: "chat", durationMs: 60000, intervalMs: 30000, goal: "Test",
    launch: () => "active", cancel, publish: () => {},
  });
  const id = threadLoops.get("chat")!.id;
  t.after(() => { threadLoops.stop("chat", id); });
  async function stop(thread: string, loop: string) {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/threads/${thread}/loops/${loop}/stop`, {method: "POST"});
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {ok: true});
  }
  await stop("other", id);
  await stop("chat", "old-id");
  assert.equal(cancel.mock.callCount(), 0);
  await stop("chat", id);
  await stop("chat", id);
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(threadLoops.get("chat"), undefined);
});

test("transformed prompts and indented examples cannot start loops", async t => {
  const thread = { id: "busy", projectId: "p", isRunning: true, providerId: "test" };
  const deps = {
    db: {
      getThread: () => thread, getProject: () => ({ id: "p", folders: [] }),
      recoverInterruptedTurns: () => 0,
      enqueueCommand: (command: unknown) => command, listQueuedCommands: () => [],
    },
    providers: { get: () => ({}) },
    wsHub: { broadcast() {} },
  };
  const app = express();
  app.use(express.json());
  app.use("/api", createThreadsRouter(deps as unknown as Parameters<typeof createThreadsRouter>[0]));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const send = (content: string, allowLoop = true) => fetch(
    `http://127.0.0.1:${addr.port}/api/threads/busy/messages`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowLoop }),
    });
  assert.equal((await send("/loop 2h run tests")).status, 409);
  assert.equal((await send("/loop 2h run tests", false)).status, 202);
  assert.equal((await send("    /loop 2h run tests")).status, 202);
  assert.equal(threadLoops.get(thread.id), undefined);
});
