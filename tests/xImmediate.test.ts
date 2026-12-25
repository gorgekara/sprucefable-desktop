import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { HarnessDb } from "../src/server/db.js";
import { ExpertStore } from "../src/server/experts/store.js";
import { spruceRouter } from "../src/server/routes/spruce.js";
import { XQueue } from "../src/server/xSchedule.js";
import { isPostNow } from "../src/shared/xSchedule.js";
import type { AgentProvider } from "../src/server/providers/types.js";

test("X commands and draft buttons publish saved text once and report actual delivery", async (t) => {
  for (const text of [
    "post it",
    "Post it now!",
    "please publish this on X",
    "tweet it",
  ])
    assert.ok(isPostNow(text));
  for (const text of [
    "don't post it",
    "post it?",
    "post it tomorrow",
    "confirm",
    "if I say post it then post it",
  ])
    assert.ok(!isPostNow(text));
  const db = new HarnessDb(":memory:");
  const account = { id: "7", username: "mock" };
  db.setSetting("spruce.x.account", JSON.stringify(account));
  const sent: string[] = [];
  const queue = new XQueue(db, {
    async history() {
      return [];
    },
    async connect() {
      return account;
    },
    async disconnect() {},
    async publish(p) {
      sent.push(p.text);
      if (p.text === "timeout") throw Error();
      return "123";
    },
  });
  const router = spruceRouter(
    db,
    new ExpertStore(db),
    {} as AgentProvider,
    [],
    queue,
  );
  const server = express()
    .use(express.json())
    .use(router)
    .listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", () => resolve(true)));
  t.after(() => {
    server.close();
    db.close();
  });
  const id = "dm:x-growth";
  const url = "http://127.0.0.1:" + (server.address() as any).port;
  const get = async () => (await fetch(url + "?room=" + id)).json();
  await get();
  function draft(text: string) {
    return db.db
      .prepare(
        "INSERT INTO spruce_posts(room,author,content,time) VALUES(?,'x-growth',?,?)",
      )
      .run(
        id,
        "\x60\x60\x60x-post\n" + JSON.stringify({ text }) + "\n\x60\x60\x60",
        Date.now(),
      ).lastInsertRowid;
  }
  async function post(args: object) {
    const r = await fetch(url, {
      method: "POST",
      headers: { Origin: url, "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        accountId: "7",
        action: "send",
        text: "post it now",
        ...args,
      }),
    });
    return r.status;
  }
  const old = draft("older");
  const postId = draft("exact copy");
  assert.equal(await post({ postId: old }), 400);
  assert.equal(await post({ postId, accountId: "8" }), 400);
  assert.deepEqual(sent, []);
  assert.deepEqual(
    (await Promise.all([post({ postId }), post({ postId })])).sort(),
    [200, 400],
  );
  assert.equal(
    (await get()).posts[1].publishedUrl,
    "https://x.com/mock/status/123",
  );
  assert.equal(
    await post({ postId: old, action: "postNow", text: "injected" }),
    200,
  );
  const uncertain = draft("timeout");
  assert.equal(await post({ postId: uncertain }), 200);
  assert.match((await get()).posts.at(-1).content, /unconfirmed/);
  assert.equal(await post({ postId: uncertain }), 400);
  const prior = draft("previous");
  const batch = draft("first");
  db.db.prepare("UPDATE spruce_posts SET content=content || char(10) || content WHERE id=?").run(batch);
  assert.equal(await post({ postId: batch }), 400);
  assert.equal(await post({ postId: batch, action: "postNow" }), 400);
  assert.equal(await post({ postId: prior }), 400);
  assert.deepEqual(sent, ["exact copy", "older", "timeout"]);
});
