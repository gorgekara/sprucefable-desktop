import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessDb } from "../src/server/db.js";
import { XQueue } from "../src/server/xSchedule.js";
import { xProposal, type XPost } from "../src/shared/xSchedule.js";

test("X scheduling requires an account and explicit approval, persists edits, claims once and handles missed or ambiguous deliveries", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "spruce-x-"));
  const path = join(dir, "test.sqlite");
  const db = new HarnessDb(path);
  const sent: string[] = [];
  const fake = {
    async connect(keys: { accessToken: string }, expectedId?: string) {
      if (expectedId === "7" && keys.accessToken === "second") return null;
      if (keys.accessToken === "second") return { id: "8", username: "other" };
      if (keys.accessToken === "invalid") throw Error("invalid");
      return { id: "7", username: "mock" };
    },
    async disconnect() {},
    async publish(post: XPost) {
      assert.equal(post.account, "7");
      sent.push(post.text);
      if (post.text === "timeout") throw Error("timeout");
      if (post.text === "rejected") throw { code: 403 };
      return "123";
    },
  };
  const q = new XQueue(db, fake);
  const server = express()
    .use(express.json())
    .use(q.router())
    .listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", () => resolve(true)));
  const url = "http://127.0.0.1:" + (server.address() as any).port;
  const second = new HarnessDb(path);
  const other = new XQueue(second, fake);
  t.after(() => {
    server.close();
    db.close();
    second.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function action(body: object, status = 200) {
    const result = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: url },
      body: JSON.stringify({ accountId: "7", ...body }),
    });
    assert.equal(result.status, status);
    return result.json();
  }
  const due = Date.now() + 300000;
  const schedule = { action: "schedule", text: "draft", due };
  assert.equal(
    xProposal('Here\n```x-post\n{"text":"draft","at":null}\n```')?.text,
    "draft",
  );
  await action(schedule, 400);
  await action({ action: "voice", accountId: null }, 400);
  const result = await action({
    action: "connect",
    appKey: "test",
    appSecret: "private",
    accessToken: "token",
    accessSecret: "secret",
  });
  assert.ok(!JSON.stringify(result).includes("private"));
  assert.deepEqual(sent, []);
  await action({ ...schedule, due: 0 }, 400);
  await action({ ...schedule, text: "a".repeat(281) }, 400);
  await action({ ...schedule, accountId: "other" }, 400);
  const id = (await action(schedule)).posts[0].id;
  await action(schedule, 400);
  await action({ action: "disconnect" }, 400);
  await action({ ...schedule, id, text: "approved" });
  const add = {
    action: "addAccount",
    appKey: "test",
    appSecret: "private",
    accessToken: "second",
    accessSecret: "secret",
  };
  await action({ ...add, accessToken: "invalid" }, 400);
  assert.equal(q.account()?.id, "7");
  await action({ ...add, action: "updateCredentials" }, 400);
  assert.equal(q.account()?.id, "7");
  await action({ ...add, action: "updateCredentials", accessToken: "token" });
  const added = await action(add);
  assert.equal(added.account.id, "8");
  assert.equal(added.accounts.length, 2);
  assert.ok(!JSON.stringify(added).includes("private"));
  assert.deepEqual(added.posts, []);
  await action({ action: "cancel", accountId: "8", id }, 400);
  await action({ ...schedule, id, accountId: "8" }, 400);
  await action({ action: "switch", id: "7", accountId: "7" }, 400);
  await action({ action: "switch", id: "99", accountId: "8" }, 400);
  await other.tick(due - 100);
  assert.deepEqual(sent, []);
  await Promise.all([other.tick(due), q.tick(due)]);
  assert.deepEqual(sent, ["approved"]);
  assert.deepEqual(other.snapshot().posts, []);
  await action({ action: "switch", id: "7", accountId: "8" });
  assert.equal(q.snapshot().posts[0].remote, "123");
  await action({ action: "cancel", id }, 400);
  const cancelled = (await action({ ...schedule, due: due + 1 })).posts[1];
  await action({ action: "cancel", id: cancelled.id });
  for (const text of ["timeout", "rejected"]) {
    await action({ ...schedule, text });
    await q.tick(due);
  }
  await action({ ...schedule, text: "miss" });
  await q.tick(due + 600001);
  await other.tick(due + 600002);
  assert.deepEqual(sent, ["approved", "timeout", "rejected"]);
  assert.deepEqual(
    q
      .snapshot()
      .posts.map((p) => p.status)
      .sort(),
    ["failed", "missed", "published", "uncertain"],
  );
  const remaining = await action({ action: "disconnect" });
  assert.equal(remaining.account.id, "8");
  assert.equal(remaining.accounts.length, 1);
  assert.deepEqual(remaining.posts, []);
  const disconnected = await action({ action: "disconnect", accountId: "8" });
  assert.equal(disconnected.account, null);
  assert.deepEqual(disconnected.accounts, []);
});
