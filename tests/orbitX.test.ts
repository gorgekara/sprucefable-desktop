import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createHash } from "node:crypto";
import { orbitRouter } from "../src/server/orbitX.js";
import { orbitToday, scheduleCommand, scheduleDestination } from "../src/shared/orbitX.js";
import { HarnessDb } from "../src/server/db.js";
import { XQueue } from "../src/server/xSchedule.js";

test("The X DM routes queue requests without sending them to the writing model", () => {
  assert.equal(scheduleCommand("Show me today’s Orbit X timeline"), "orbit");
  assert.equal(scheduleCommand("show my posts"), undefined);
  assert.equal(scheduleCommand("show scheduled posts on Orbit X today"), "orbit");
  assert.equal(scheduleCommand("check orbit x"), "orbit");
  assert.equal(scheduleCommand("Can you check my Orbit X queue today?"), "orbit");
  assert.equal(scheduleCommand("what do i have scheduled today"), "queue");
  assert.equal(scheduleCommand("What’s scheduled on Orbit X for today?"), "orbit");
  assert.equal(scheduleCommand("why can’t you check orbit x?"), undefined);
  assert.equal(scheduleCommand("schedule a post on Orbit X today"), undefined);
  assert.equal(scheduleCommand("connect to Orbit X MCP"), "orbit");
  assert.equal(scheduleCommand("show my scheduled posts on Orbit X"), "orbit");
  assert.equal(scheduleCommand("Show me my scheduled posts"), "queue");
  assert.equal(scheduleCommand("write about Orbit X"), undefined);
});

test("Orbit OAuth, account selection, paid guard, scheduled threads and single delivery", async (t) => {
  let secret: string | null = null,
    paid = false,
    refreshes = 0,
    challenge = "",
    saves = 0;
  const vault = async () => ({
    getPassword: async () => secret,
    setPassword: async (s: string) => {
      secret = s;
    },
    deleteCredential: async () => {
      secret = null;
    },
  });
  const due = Date.now() + 600000;
  const posts = [
    {
      id: "1",
      text: ["part one", "part two"],
      scheduled_for: new Date(due).toISOString(),
    },
  ];
  const request: typeof fetch = async (url, init) => {
    const path = new URL(String(url));
    assert.equal(path.origin, "https://getorbitx.app");
    const body = JSON.parse(String(init?.body));
    if (path.pathname === "/oauth/register")
      return Response.json({ client_id: "client" });
    if (path.pathname === "/oauth/token") {
      if (body.grant_type === "authorization_code")
        assert.equal(
          createHash("sha256").update(body.code_verifier).digest("base64url"),
          challenge,
        );
      else {
        assert.equal(body.refresh_token, "refresh-secret");
        refreshes++;
      }
      return Response.json({
        access_token: "access-secret",
        refresh_token: "refresh-secret",
        expires_in: refreshes ? 3600 : 1,
      });
    }
    assert.equal(path.pathname, "/mcp");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer access-secret",
    );
    const { name, arguments: args } = body.params;
    const reply = (value: object) =>
      Response.json({
        id: body.id,
        result: { content: [{ type: "text", text: JSON.stringify(value) }] },
      });
    if (name === "list_accounts")
      return reply({
        plan_active: paid,
        accounts: [
          { handle: "alpha", can_post: true },
          { handle: "beta", can_post: true },
        ],
      });
    assert.equal(args.account, "beta");
    if (name === "get_voice") return reply({ account: "@beta", voice: "Short and warm" });
    if (name === "list_scheduled")
      return reply({ account: "@beta", scheduled_total: posts.length, posts });
    assert.equal(name, "save_post");
    assert.equal(args.action, "schedule");
    assert.equal(args.at, new Date(due).toISOString());
    saves++;
    if (args.parts[0] === "timeout") throw Error("network");
    posts.push({ id: "2", text: args.parts, scheduled_for: args.at });
    return reply({ saved: true, post: { id: "2", status: "queued" } });
  };
  const orbit = orbitRouter(vault, request);
  const server = express()
    .use(express.json())
    .use("/api/spruce/x/orbit", orbit)
    .listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const origin =
    "http://127.0.0.1:" +
    (server.address() as import("node:net").AddressInfo).port;
  async function post(action: string, args: object = {}, status = 200) {
    const r = await fetch(origin + "/api/spruce/x/orbit", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...args }),
    });
    const text = await r.text();
    assert.doesNotMatch(text, /secret/);
    assert.equal(r.status, status, text);
    return JSON.parse(text);
  }
  const link = new URL((await post("connect")).url);
  challenge = link.searchParams.get("code_challenge")!;
  const callback =
    link.searchParams.get("redirect_uri") +
    "?code=code&state=" +
    link.searchParams.get("state");
  assert.equal((await fetch(callback)).status, 200);
  assert.equal((await fetch(callback)).status, 400);
  const args = { text: "hello", handle: "beta", confirmed: true, due };
  await post("schedule", args, 400);
  assert.equal(refreshes, 1);
  paid = true;
  assert.match(await orbit.voicePrompt(), /No Orbit X voice/);
  assert.match(await orbit.voicePrompt("missing"), /No Orbit X voice/);
  const voice = await orbit.voicePrompt("Beta");
  assert.match(voice, /Short and warm/);
  assert.doesNotMatch(voice, /secret|part one/);
  assert.equal((await post("list")).handle, "");
  assert.equal(
    (await post("list", { handle: "beta" })).posts[0].text,
    "part one\n\npart two",
  );
  await post("schedule", { ...args, handle: "other" }, 400);
  await post("schedule", { ...args, confirmed: false }, 400);
  assert.equal(saves, 0);
  await post("schedule", args);
  await post("schedule", args, 400);
  assert.equal(saves, 1);
  assert.match(
    (await post("schedule", { ...args, text: "timeout" }, 400)).error,
    /confirmed/,
  );
  assert.equal(saves, 2);
  await post("disconnect");
  assert.equal(secret, null);
});

test("Spruce cloud sign-in keeps new Mac schedules in SQLite alongside legacy cloud entries", async (t) => {
  const db = new HarnessDb(":memory:");
  const account = { id: "7", username: "test", cloud: true };
  db.setSetting("spruce.x.account", JSON.stringify(account));
  db.setSetting("spruce.x.cloud.7", "1");
  const due = Date.now() + 600000;
  db.setSetting(
    "spruce.x.queue.7",
    JSON.stringify([
      {
        id: "old",
        account: "7",
        text: "legacy",
        status: "scheduled",
        due: due + 500,
      },
    ]),
  );
  const calls: object[] = [];
  const q = new XQueue(db, undefined, async (id, action, args) => {
    calls.push({ id, action, args });
    const post = {
      id: "relay",
      account: id,
      username: "test",
      text: "due",
      due,
      status: "published",
      remote: "123",
      error: null,
    };
    return { post, posts: [post] };
  });
  const server = express()
    .use(express.json())
    .use(q.router())
    .listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    db.close();
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const origin =
    "http://127.0.0.1:" +
    (server.address() as import("node:net").AddressInfo).port;
  async function act(body: object) {
    const res = await fetch(origin, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: "7", destination: "local", ...body }),
    });
    assert.equal(res.status, 200);
  }
  await act({ action: "schedule", text: "Mac only", due });
  const [mac, legacy] = q.snapshot().posts;
  assert.equal(mac.text, "Mac only");
  assert.equal(legacy.cloud, true);
  assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM x_posts").get()?.n, 1);
  await q.tick(due - 1000);
  assert.equal(q.snapshot().posts[0].status, "scheduled");
  await act({ action: "cancel", id: mac.id });
  assert.equal(q.snapshot().posts.length, 1);
  assert.equal(q.snapshot().posts[0].id, "old");
  assert.equal(calls.length, 0);
  await act({ action: "schedule", text: "due", due });
  await Promise.all([q.tick(due), q.tick(due)]);
  assert.deepEqual(calls, [{ id: "7", action: "now", args: { text: "due" } }]);
  assert.equal(q.snapshot().posts[0].remote, "123");
});

test("Orbit timeline uses local midnight boundaries and chronological order", () => {
  const now = new Date(2026, 2, 29, 12);
  const posts = [24, 16, -1, 0, 9].map(hour => ({
    id: String(hour), text: "Post", due: new Date(2026, 2, 29, hour).getTime(),
  }));
  assert.deepEqual(orbitToday(posts, now).map(p => p.id), ["0", "9", "16"]);
  assert.deepEqual(orbitToday(posts, new Date(2026, 3, 1)), []);
});

test("Orbit DM lookups render inline only for schedule requests", () => {
  for (const request of [
    "what i have scheduled in orbit x",
    "sho scheduled posts for orbit x",
    "what posts do I have scheduled on Orbit X today?",
    "check Orbit X",
    "Show me today's Orbit X timeline",
  ]) assert.equal(scheduleDestination(request, null), "timeline", request);
  assert.equal(scheduleDestination("connect Orbit X", null), "orbit");
  assert.equal(scheduleDestination("show all scheduled posts on Orbit X", null), "orbit");
  assert.equal(scheduleDestination("show my scheduled posts on X", "orbit"), "spruce");
  assert.equal(scheduleDestination("write a post about Orbit X", "orbit"), undefined);
  assert.equal(scheduleDestination("schedule a post on Orbit X today", "orbit"), undefined);
});
