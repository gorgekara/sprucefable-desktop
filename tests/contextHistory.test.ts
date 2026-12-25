import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessDb } from "../src/server/db";
import type { Message } from "../src/shared/types";
import express from "express";
import { once } from "node:events";
import { createThreadsRouter } from "../src/server/routes/threads";
import { prependHistory, refreshLatestPage } from "../src/client/lib/useTranscriptHistory";
import { threadEvidence } from "../src/client/lib/threadEvidence";
import { api } from "../src/client/lib/api";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "context-"));
  const file = join(dir, "test.sqlite");
  let db = new HarnessDb(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const createdAt = new Date().toISOString();
  db.createProject({
    id: "proj",
    name: "Test",
    path: dir,
    folders: [],
    kind: "web",
    description: "",
    isGitRepo: false,
    gitBranch: null,
    storeExpertsInRepo: false,
    createdAt,
    updatedAt: createdAt,
  });
  db.createThread({
    id: "t",
    projectId: "proj",
    title: "Test",
    providerId: "codex",
    providerSessionId: "old",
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
  const message = (id: string): Message => ({
    id,
    threadId: "t",
    role: "assistant",
    content: id,
    thoughts: "",
    attachments: [],
    orchestration: null,
    consultations: [],
    toolCalls: [],
    usage: null,
    status: "done",
    createdAt,
  });
  for (let i = 0; i < 126; i++) db.createMessage(message("row" + i));
  return {
    db,
    message,
    reopen: () => {
      db.close();
      db = new HarnessDb(file);
      return db;
    },
  };
}

test("three compactions retain source rows, FTS, checkpoints and attachments across restart", (t) => {
  const { db, message, reopen } = setup(t);
  db.updateMessage("row1", {
    content: "decision on marmalade",
    attachments: [
      { id: "f", name: "chart", kind: "image", mimeType: "image/png", sizeBytes: 12, url: "/files/f" },
    ],
  });
  db.setMessageCheckpoint("row1", "1234567");
  const before = db.listMessages("t");
  for (const end of [50, 80, 124]) {
    const active = db.listContextMessages("t");
    const ids = active
      .slice(
        0,
        active.findIndex((m) => m.id === "row" + end)
      )
      .map((m) => m.id);
    const next = db.compactThreadMessages("t", ids, message("summary" + end));
    assert.equal(next.length, 127 - end);
    assert.equal(next[0].content, "summary" + end);
    assert.equal(db.getThread("t")!.providerSessionId, null);
  }
  const fresh = reopen();
  assert.deepEqual(fresh.listMessages("t"), before);
  assert.equal(fresh.searchGlobalWorkspace("marmalade").messages.length, 1);
  assert.equal(fresh.listContextMessages("t").length, 3);
  assert.equal(fresh.listTranscript("t", 60).at(-3)?.contextSummary?.covered, 124);
  fresh.deleteMessage("row123");
  assert.deepEqual(fresh.listContextMessages("t"), fresh.listMessages("t"));
});

test("history pages are stable across tied timestamps, bounded by thread, and never overlap", (t) => {
  const { db } = setup(t);
  const latest = db.listTranscript("t", 60);
  const previous = db.listTranscript("t", 60, latest[0].id);
  const first = db.listTranscript("t", 60, previous[0].id);
  assert.deepEqual(
    [latest[0].historyBefore, previous[0].historyBefore, first[0].historyBefore],
    [66, 6, undefined]
  );
  assert.deepEqual(
    [...first, ...previous, ...latest].map((m) => m.id),
    db.listMessages("t").map((m) => m.id)
  );
  assert.throws(() => db.listTranscript("other", 60, "row100"), /changed/);
});

test("paging keeps streamed edits and ignores late pages for a different selection", (t) => {
  const { db } = setup(t);
  const recent = db.listTranscript("t", 60);
  const earlier = db.listTranscript("t", 60, recent[0].id);
  recent[1].content = "streamed";
  const merged = prependHistory(recent, earlier, recent[0].id);
  assert.equal(merged[61].content, "streamed");
  assert.equal(merged[0].historyBefore, 6);
  assert.equal(merged[60].historyBefore, undefined);
  assert.equal(prependHistory(merged, earlier, recent[0].id), merged);
  const current = refreshLatestPage(merged, db.listTranscript("t", 60));
  assert.equal(current.length, 120);
  assert.equal(current[0].historyBefore, 6);
  assert.equal(current[60].historyBefore, undefined);
  db.deleteMessage("row1");
  assert.equal(refreshLatestPage(current, db.listTranscript("t", 60)).length, 60);
});

test("follow-up quotes the open issue after a long reply and supersedes rerun failures", (t) => {
  const { message } = setup(t);
  const row = message("result");
  row.content = "Done. " + "Passing. ".repeat(90) + "The payment sandbox still needs a test.";
  row.toolCalls = [{ toolCallId: "1", title: "lint", kind: "command", status: "failed", exitCode: 1 }];
  assert.equal(threadEvidence([row])?.claim, "The payment sandbox still needs a test.");
  assert.equal(threadEvidence([row])?.failure, "lint · exit 1");
  row.toolCalls.push({ ...row.toolCalls[0], toolCallId: "2", status: "completed", exitCode: 0 });
  assert.equal(threadEvidence([row])?.failure, null);
  assert.equal(threadEvidence([row, message("Passed.")])?.question, undefined);
});

test("lost response uses the same client turn ID, application errors do not retry", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    calls.push(String(init.body));
    if (calls.length === 1) throw new TypeError("Network disconnected");
    return Response.json({}, { status: calls.length === 2 ? 202 : 400 });
  });
  await api.sendMessage("t", { content: "message", clientTurnId: crypto.randomUUID() });
  assert.equal(calls.length, 2);
  assert.equal(calls[0], calls[1]);
  await assert.rejects(api.sendMessage("t", { content: "another", clientTurnId: crypto.randomUUID() }));
  assert.equal(calls.length, 3);
});

test("HTTP retries create one thread and queue one item even after restart", async (t) => {
  const fixture = setup(t);
  const key = crypto.randomUUID();
  const start = async (db: HarnessDb) => {
    const app = express();
    app.use(express.json());
    app.use(
      "/api",
      createThreadsRouter({
        db,
        providers: { getDefaultId: () => "codex", get: () => ({ id: "codex", getCachedStatus: () => ({}) }) },
        wsHub: { broadcast() {} },
      } as unknown as Parameters<typeof createThreadsRouter>[0])
    );
    const server = app.listen(0, "127.0.0.1");
    t.after(() => {
      server.close();
      server.closeAllConnections();
    });
    await once(server, "listening");
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    return (path: string, content: string) =>
      fetch("http://127.0.0.1:" + addr.port + "/api/" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientTurnId: key, content }),
      });
  };
  const post = await start(fixture.db);
  const create = "projects/proj/threads";
  const [first, second] = await Promise.all([post(create, ""), post(create, "")]);
  const { id } = await first.json();
  assert.ok(id);
  assert.equal(id, (await second.json()).id);
  assert.equal(fixture.db.listThreads("proj").length, 2);
  fixture.db.updateThread(id, { isRunning: true });
  const send = "threads/" + id + "/messages";
  for (const r of await Promise.all([post(send, "hi"), post(send, "hi")])) {
    assert.equal(r.status, 202);
    assert.equal((await r.json()).queuedCommand.id, key);
  }
  assert.equal((await post(send, "changed")).status, 409);
  const db = fixture.reopen();
  const replay = await start(db);
  assert.equal((await replay(send, "hi")).status, 202);
  assert.equal(db.listQueuedCommands(id).length, 1);
});

test("thread search returns compact ordered windows across ties, tool output and expert briefs", t => {
  const { db } = setup(t);
  const first = db.findTranscript("t", "RoW", 0);
  assert.equal(first.total, 126);
  assert.equal(first.messages.length, 11);
  assert.deepEqual(first.hits.map(hit => hit.index), [0, 1, 2, 3, 4]);
  const middle = db.findTranscript("t", "row", 67);
  assert.equal(middle.messages.length, 21);
  assert.equal(middle.messages[10].id, "row67");
  assert.equal(middle.target, "row67");
  assert.equal(db.findTranscript("t", "row", 999).target, "row125");
  assert.equal(db.findTranscript("other", "", 0, "row67").target, null);
  assert.equal(db.findTranscript("t", "row", 0, "row44").target, "row44");
  db.updateMessage("row41", { toolCalls: [{ toolCallId: "x", title: "Tests", kind: "command", status: "completed", diffText: "Čaj [+%]" }] });
  db.updateMessage("row45", { consultations: [{ name:"Research", brief:"Inspect čaj" }] as Message["consultations"] });
  db.updateMessage("row52", { thoughts: "one more ČAJ" });
  const result = db.findTranscript("t", "čaj", 1);
  assert.deepEqual(result.hits.map(h => h.id), ["row41", "row45", "row52"]);
  assert.equal(result.target, "row45");
  assert.equal(db.findTranscript("t", "[+%]").total, 1);
  assert.equal(db.findTranscript("t", "no matches").messages.length, 0);
});

test("follow-ups respect resolutions, latest replies, explicit requests and quoted copy", t => {
  const { message } = setup(t);
  const reply = (content: string) => ({...message("m"),content});
  for (const text of ["The import failed. I fixed it and the rerun passed.", "No further action is required.", "The label now reads “Pending approval”.", "The task is no longer blocked by that dependency."]) {
    assert.equal(threadEvidence([reply(text)])?.question, undefined, text);
  }
  for (const text of ["The export is broken.", "I haven't verified dark mode.", "Awaiting your confirmation.", "We are unable to access the build.", "Can you choose a port?"]) {
    assert.equal(threadEvidence([reply(text)])?.question, text);
  }
  assert.equal(threadEvidence([reply("Which package?"),{...message("u"),role:"user",content:"Desktop"}]),null);
  assert.equal(threadEvidence([reply("Waiting for approval. All checks passed.")])?.question,"Waiting for approval.");
});
