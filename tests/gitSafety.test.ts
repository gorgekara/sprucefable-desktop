import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { test, type TestContext } from "node:test";
import express from "express";
import { HarnessDb } from "../src/server/db.js";
import { createThreadsRouter } from "../src/server/routes/threads.js";
import { createProjectsRouter } from "../src/server/routes/projects.js";
import { createGitWorktree, removeGitWorktree } from "../src/server/fsService.js";
import { acquireCheckout, acquireJobCheckout, acquireTurnCheckout, resolveThreadWorkspace } from "../src/server/gitSafety.js";
import {
  captureGitCheckpoint,
  previewGitCheckpoint,
  restoreGitCheckpoint,
  listRestoreHistory,
} from "../src/server/gitCheckpoints.js";

function fixture(t: TestContext) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "spruce-git-")));
  const repo = path.join(tmp, "repo");
  const cwd = path.join(repo, "app");
  const old = process.env.BLDY_DATA_DIR;
  process.env.BLDY_DATA_DIR = path.join(tmp, "data");
  t.after(() => {
    if (old) process.env.BLDY_DATA_DIR = old;
    else delete process.env.BLDY_DATA_DIR;
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const write = (relative: string, text: string) => fs.writeFileSync(path.join(cwd, relative), text);
  const read = (relative: string) => fs.readFileSync(path.join(cwd, relative), "utf8");
  fs.mkdirSync(cwd, { recursive: true });
  git("init", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  write("code", "original");
  write("other", "before");
  write("../sibling", "outside");
  git("add", ".");
  git("commit", "-qm", "base");
  const index = () => fs.readFileSync(path.join(repo, ".git/index"));
  return { tmp, repo, cwd, git, write, read, index };
}

test("preview only changes selected working files, preserves exact index, and supports durable per-file undo", async (t) => {
  const { cwd, write, read, git, index } = fixture(t);
  const checkpoint = await captureGitCheckpoint(cwd);
  assert.ok(checkpoint);
  write("code", "staged");
  git("add", "app/code");
  write("code", "unstaged");
  write("other", "independent");
  write("notes", "untracked");
  write("../sibling", "sibling edit");
  const before = index();
  const preview = await previewGitCheckpoint(cwd, checkpoint, "thread");
  assert.deepEqual(
    preview.files.map((f) => f.path),
    ["code", "notes", "other"]
  );
  assert.equal(preview.files[0].staged, true);
  assert.match(preview.files[0].diff!, /-unstaged[\s\S]*\+original/);
  assert.equal(read("code"), "unstaged");
  assert.deepEqual(index(), before);
  await assert.rejects(
    restoreGitCheckpoint(cwd, checkpoint, "thread", { ...preview, paths: ["../sibling"] }),
    /outside/
  );
  const { safetyCheckpoint } = await restoreGitCheckpoint(cwd, checkpoint, "thread", {
    ...preview,
    paths: ["code"],
  });
  assert.equal(read("code"), "original");
  assert.equal(read("other"), "independent");
  assert.equal(read("notes"), "untracked");
  assert.equal(read("../sibling"), "sibling edit");
  assert.deepEqual(index(), before);
  git("gc", "--prune=now");
  assert.equal((await listRestoreHistory(cwd, "thread"))[0].checkpointRef, safetyCheckpoint);
  assert.deepEqual(await listRestoreHistory(cwd, "different"), []);
  const undo = await previewGitCheckpoint(cwd, safetyCheckpoint, "thread", true);
  assert.deepEqual(
    undo.files.map((f) => f.path),
    ["code"]
  );
  await restoreGitCheckpoint(cwd, safetyCheckpoint, "thread", { ...undo, paths: ["code"] }, true);
  assert.equal(read("code"), "unstaged");
  assert.equal(git("show", ":app/code"), "staged");
  assert.equal(git("branch", "--show-current"), "main");
});

test("drift, missing backup, symlink, wrong scope and overlapping checkout writes fail closed", async (t) => {
  const { repo, cwd, write, read, git, index } = fixture(t);
  const checkpoint = await captureGitCheckpoint(cwd);
  assert.ok(checkpoint);
  write("code", "edit");
  const before = index();
  const preview = await previewGitCheckpoint(cwd, checkpoint, "a");
  await assert.rejects(previewGitCheckpoint(repo, checkpoint, "a"), /changed/);
  const release = acquireCheckout(repo);
  await assert.rejects(previewGitCheckpoint(cwd, checkpoint, "b"), /busy/);
  release();
  write("code", "newer");
  await assert.rejects(
    restoreGitCheckpoint(cwd, checkpoint, "a", { ...preview, paths: ["code"] }),
    /changed/
  );
  const second = await previewGitCheckpoint(cwd, checkpoint, "a");
  fs.writeFileSync(path.join(repo, ".git/refs/sprucefable/restores"), "blocked");
  await assert.rejects(restoreGitCheckpoint(cwd, checkpoint, "a", { ...second, paths: ["code"] }));
  assert.equal(read("code"), "newer");
  assert.deepEqual(index(), before);
  fs.unlinkSync(path.join(cwd, "code"));
  fs.symlinkSync("../sibling", path.join(cwd, "code"));
  await assert.rejects(previewGitCheckpoint(cwd, checkpoint, "a"), /symlink/);
  assert.equal(read("../sibling"), "outside");
  git("checkout", "-qb", "different");
  await assert.rejects(previewGitCheckpoint(cwd, checkpoint, "a"), /changed/);
});

async function routes(t: TestContext) {
  const fx = fixture(t);
  const { tmp, cwd } = fx;
  const dbPath = path.join(tmp, "test.db");
  const db = new HarnessDb(dbPath);
  const dest = path.join(tmp, "destination");
  fs.mkdirSync(dest);
  db.db
    .prepare(
      "INSERT INTO projects (id,name,path,kind,created_at,updated_at) VALUES ('source','Repo',?,'general','1','1'),('dest','Dest',?,'general','1','1')"
    )
    .run(cwd, dest);
  const wt = await createGitWorktree(cwd, "source", "feature");
  const root = path.dirname(wt.worktreePath);
  db.db
    .prepare(
      "INSERT INTO threads (id,project_id,title,worktree_path,worktree_branch,created_at,updated_at) VALUES ('one','source','One',?,?,'1','1'),('two','source','Two',NULL,NULL,'1','1')"
    )
    .run(wt.worktreePath, wt.branch);
  const checkpoint = await captureGitCheckpoint(wt.worktreePath);
  assert.ok(checkpoint);
  db.db
    .prepare(
      "INSERT INTO messages (id,thread_id,role,content,created_at,checkpoint_ref) VALUES ('msg','one','user','change','1',?)"
    )
    .run(checkpoint);
  const calls: string[] = [];
  const deps = {
    db,
    providers: { get: () => ({ cancelTurn: async () => undefined, runTurn: () => calls.push("turn") }) },
    wsHub: { broadcast() {}, cancelThreadPermissions() {} },
  };
  const server = express()
    .use(express.json())
    .use(createThreadsRouter(deps as unknown as Parameters<typeof createThreadsRouter>[0]))
    .use(createProjectsRouter(deps as unknown as Parameters<typeof createProjectsRouter>[0]))
    .listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  // Close connections and SQLite before removing the isolated data directory.
  t.after(() => {
    server.close();
    db.close();
  });
  const request = async (url: string, body?: object, method = "POST") =>
    fetch(`http://127.0.0.1:${address.port}${url}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const writeWorktree = (rel: string, value: string) =>
    fs.writeFileSync(path.join(wt.worktreePath, rel), value);
  return { ...fx, db, dbPath, dest, request, wt, root, checkpoint, calls, gitWt: git, writeWorktree };
}

test("moving conversation metadata, deletion, purge and cleanup preserve the attached dirty worktree and origin", async (t) => {
  const { db, dbPath, cwd, request, wt, root, gitWt, writeWorktree, dest } = await routes(t);
  writeWorktree("code", "staged");
  gitWt("add", "app/code");
  writeWorktree("code", "unstaged");
  writeWorktree("notes", "new");
  const index = path.join(gitWt("rev-parse", "--absolute-git-dir"), "index");
  const before = fs.readFileSync(index);
  const moved = await request("/threads/one", { projectId: "dest" }, "PATCH");
  assert.equal(moved.status, 200);
  const thread = db.getThread("one")!;
  assert.equal(thread.worktreeProjectPath, cwd);
  assert.equal(thread.projectId, "dest");
  assert.equal(resolveThreadWorkspace(thread, { path: dest }), wt.worktreePath);
  assert.throws(
    () => resolveThreadWorkspace({ ...thread, worktreeProjectPath: dest }, { path: dest }),
    /unavailable/
  );
  assert.equal((await request("/threads/one?permanent=1", undefined, "DELETE")).status, 409);
  assert.equal((await request("/projects/dest?permanent=1", undefined, "DELETE")).status, 409);
  assert.equal((await request("/threads/one/worktree?force=1", undefined, "DELETE")).status, 409);
  await assert.rejects(removeGitWorktree(cwd, wt.worktreePath, wt.branch, true), /uncommitted/);
  db.archiveThread("one");
  assert.equal((await request("/archive/purge")).status, 409);
  const reopened = new HarnessDb(dbPath);
  assert.equal(reopened.getThread("one")?.worktreePath, wt.worktreePath);
  assert.equal(reopened.getThread("one")?.worktreeProjectPath, cwd);
  reopened.close();
  assert.equal(fs.readFileSync(path.join(root, "app/code"), "utf8"), "unstaged");
  assert.equal(fs.readFileSync(path.join(root, "app/notes"), "utf8"), "new");
  assert.deepEqual(fs.readFileSync(index), before);
  assert.equal(gitWt("branch", "--show-current"), "feature");
});

test("missing worktree blocks send, fork, Git edits and both restore routes until Locate reconnects the same checkout", async (t) => {
  const { root, tmp, wt, db, request, write, read, index, calls, checkpoint, writeWorktree } =
    await routes(t);
  writeWorktree("code", "worktree edit");
  const preview = await (await request("/threads/one/restore-preview", { messageId: "msg" })).json();
  assert.equal(preview.files[0].path, "code");
  const payload = {
    messageId: "msg",
    mode: "files_only",
    selection: { previewToken: preview.previewToken, paths: ["code"] },
  };
  write("code", "main independent");
  write("notes", "only on main");
  const before = index();
  const offline = path.join(tmp, "offline");
  fs.renameSync(root, offline);
  for (const [url, body] of [
    ["/threads/one/messages", { content: "go" }],
    ["/threads/one/retry", {}],
    ["/threads/one/rewind", payload],
    ["/threads/one/restore-checkpoint", { checkpointRef: checkpoint, selection: payload.selection }],
    ["/threads/one/worktree/merge", {}],
    ["/threads/one/fork", { useWorktree: true }],
    ["/projects/source/git/stage", { folder: wt.worktreePath }],
  ] as const) {
    const response = await request(url, body);
    assert.ok(response.status === 400 || response.status === 409, url);
    assert.match((await response.json()).error, /unavailable/);
  }
  assert.deepEqual(calls, []);
  assert.equal(read("code"), "main independent");
  assert.equal(read("notes"), "only on main");
  assert.deepEqual(index(), before);
  assert.equal(db.getThread("one")?.worktreePath, wt.worktreePath);
  const folder = path.join(offline, "app");
  const located = await request("/threads/one/worktree/recover", { action: "locate", folder });
  assert.equal(located.status, 200, await located.text());
  assert.equal(db.getThread("one")?.worktreePath, folder);
  assert.equal(
    (await request("/threads/one/rewind", payload)).status,
    400,
    "old preview must expire on move"
  );
  const refreshed = await (await request("/threads/one/restore-preview", { messageId: "msg" })).json();
  const applied = await request("/threads/one/rewind", {
    ...payload,
    selection: { ...payload.selection, previewToken: refreshed.previewToken },
  });
  assert.equal(applied.status, 200, await applied.text());
  const history = await request("/threads/one/restore-history", undefined, "GET");
  assert.equal(history.status, 200);
  const entries = await history.json();
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].paths, ["code"]);
  assert.equal(fs.readFileSync(path.join(folder, "code"), "utf8"), "original");
  assert.equal(read("code"), "main independent");
  assert.deepEqual(index(), before);
});

test("Recreate starts a fresh branch at the isolated tip and leaves the offline worktree untouched", async (t) => {
  const { root, tmp, db, request, gitWt, writeWorktree } = await routes(t);
  writeWorktree("code", "feature tip");
  gitWt("commit", "-qam", "feature");
  writeWorktree("code", "offline edit");
  const offline = path.join(tmp, "offline");
  fs.renameSync(root, offline);
  const response = await request("/threads/one/worktree/recover", { action: "recreate" });
  assert.equal(response.status, 200, await response.text());
  const thread = db.getThread("one")!;
  assert.notEqual(thread.worktreeBranch, "feature");
  assert.equal(fs.readFileSync(path.join(thread.worktreePath!, "code"), "utf8"), "feature tip");
  assert.equal(fs.readFileSync(path.join(offline, "app/code"), "utf8"), "offline edit");
  assert.equal((await request("/threads/one/worktree", undefined, "DELETE")).status, 200);
  assert.equal(db.getThread("one")?.worktreePath, null);
});

test("explicit creates and removals can be undone independently, including binary and literal-path files", async (t) => {
  const { cwd, write, read, index } = fixture(t);
  const bytes = Buffer.from([0x00, 0xff, 0x09, 0x0a]);
  const special = path.join(cwd, "notes [1].bin");
  const snapshot = await captureGitCheckpoint(cwd);
  assert.ok(snapshot);
  fs.unlinkSync(path.join(cwd, "code"));
  fs.writeFileSync(special, bytes);
  write("notes 1.bin", "unrelated");
  const before = index();
  const first = await previewGitCheckpoint(cwd, snapshot, "thread");
  const { safetyCheckpoint } = await restoreGitCheckpoint(cwd, snapshot, "thread", {
    ...first,
    paths: ["code", "notes [1].bin"],
  });
  assert.equal(read("code"), "original");
  assert.equal(fs.existsSync(special), false);
  const second = await previewGitCheckpoint(cwd, safetyCheckpoint, "thread", true);
  assert.deepEqual(
    second.files.map((f) => f.path),
    ["code", "notes [1].bin"]
  );
  await restoreGitCheckpoint(cwd, safetyCheckpoint, "thread", { ...second, paths: ["notes [1].bin"] }, true);
  assert.deepEqual(fs.readFileSync(special), bytes);
  assert.equal(read("notes 1.bin"), "unrelated");
  assert.equal(read("code"), "original");
  assert.deepEqual(index(), before);
});

test("chat turns wait in order, allow independent checkouts and release cancelled waiters", async (t) => {
  const { repo, cwd, tmp } = fixture(t);
  const other = path.join(tmp, "other");
  fs.mkdirSync(other);
  const release = acquireCheckout(repo);
  const controller = new AbortController();
  const cancelled = new AbortController();
  const waiting = t.mock.fn();
  const first = acquireTurnCheckout([cwd, other], controller.signal, waiting);
  const stopped = acquireTurnCheckout([repo], cancelled.signal, waiting);
  const next = acquireTurnCheckout([repo], controller.signal, waiting);
  const independent = await acquireTurnCheckout([other], controller.signal, waiting);
  independent();
  assert.equal(waiting.mock.callCount(), 3);
  cancelled.abort();
  await assert.rejects(stopped, { name: "AbortError" });
  assert.throws(() => acquireCheckout(cwd), /busy/);
  release();
  const finish = await first;
  assert.throws(() => acquireCheckout(other), /busy/);
  assert.throws(() => acquireCheckout(repo), /busy/);
  finish();
  const last = await next;
  assert.throws(() => acquireCheckout(cwd), /busy/);
  last();
  acquireCheckout(repo, other)();
});

test("waiting writers see each successive holder and a late release cannot free a replacement", async t => {
  const { repo, cwd } = fixture(t);
  const owner = new AbortController();
  const next = new AbortController();
  const last = new AbortController();
  const seen: string[] = [];
  const releaseOld = await acquireTurnCheckout([cwd], owner.signal, assert.fail, { title: "Landing page" });
  const second = acquireTurnCheckout([repo], next.signal, () => {}, { title: "Settings" });
  const third = acquireTurnCheckout([repo], last.signal, title => seen.push(title));
  assert.deepEqual(seen, ["Landing page"]);
  owner.abort();
  const releaseNext = await second;
  assert.deepEqual(seen, ["Landing page", "Settings"]);
  releaseOld();
  assert.throws(() => acquireCheckout(cwd), /busy/);
  releaseNext();
  (await third)();
  acquireCheckout(repo)();
});

test("recover an abandoned turn without expiring a live writer or its other folders", { timeout: 5000 }, async t => {
  const { repo, cwd, tmp } = fixture(t);
  const other = path.join(tmp, "second");
  fs.mkdirSync(other);
  let alive = true;
  const owner = new AbortController();
  const waiting = new AbortController();
  const release = await acquireTurnCheckout([cwd, other], owner.signal, assert.fail, {
    title: "Old chat", isActive: () => alive,
  });
  const next = acquireTurnCheckout([repo], waiting.signal, () => {});
  assert.throws(() => acquireCheckout(other), /busy/);
  alive = false;
  const finish = await next;
  acquireCheckout(other)();
  release();
  assert.throws(() => acquireCheckout(repo), /busy/);
  finish();
});

test("background recordings identify the chat and release every project folder on cancel", async t => {
  const { repo, tmp } = fixture(t);
  const extra = path.join(tmp, "other");
  fs.mkdirSync(extra);
  const job = new AbortController();
  const release = acquireJobCheckout([repo, extra], job.signal, "QA recording for Settings");
  const blockers: string[] = [];
  const next = acquireTurnCheckout([extra], new AbortController().signal, title => blockers.push(title));
  assert.deepEqual(blockers, ["QA recording for Settings"]);
  job.abort();
  const done = await next;
  release();
  acquireCheckout(repo)();
  assert.throws(() => acquireCheckout(extra), /busy/);
  done();
});
