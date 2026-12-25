const { Miniflare, Response } = require("miniflare");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
test("Cloud scheduling, isolation, refresh, cancellation and ambiguous results in workerd", async (t) => {
  const sent = [];
  let grants = 0;
  const mf = new Miniflare({
    workers: [
      {
        name: "x",
        modules: true,
        scriptPath: __dirname + "/worker.mjs",
        compatibilityDate: "2026-01-14",
        bindings: {
          CLIENT_ID: "testclient",
          DATA_KEY: randomBytes(32).toString("base64"),
        },
        ratelimits: {
          LOGIN_LIMIT: {
            namespace_id: "3701",
            simple: { limit: 10, period: 60 },
          },
        },
        durableObjects: { ACCOUNTS: { className: "Account", useSQLite: true } },
        outboundService: async (req) => {
          const url = new URL(req.url);
          assert.equal(url.host, "api.x.com");
          if (url.pathname === "/2/oauth2/token") {
            grants++;
            return Response.json({
              access_token: "test",
              refresh_token: "hidden",
              expires_in: grants === 1 ? 5 : 7200,
              scope: "tweet.read users.read tweet.write offline.access",
            });
          }
          if (url.pathname === "/2/users/me")
            return Response.json({ data: { id: "42", username: "tester" } });
          if (url.pathname === "/2/tweets") {
            const { text } = await req.json();
            sent.push(text);
            if (text === "unknown")
              return new Response("Oops", { status: 502 });
            return Response.json({ data: { id: "777" } });
          }
          throw Error("Unexpected request");
        },
      },
    ],
  });
  t.after(() => mf.dispose());
  const base = "https://x.sprucefable.com";
  const call = async (path, data, key = "", status = 200) => {
    const body = JSON.stringify(data);
    const res = await mf.dispatchFetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
        "Content-Length": String(Buffer.byteLength(body)),
      },
      body,
    });
    const value = await res.json();
    assert.equal(res.status, status, value.error);
    assert(!JSON.stringify(value).includes("hidden"));
    return value;
  };
  const result = await call("/exchange", {
    code: "one",
    verifier: "a".repeat(50),
  });
  const q = (action, fields = {}, status) =>
    call("/queue", { action, account: "42", ...fields }, result.key, status);
  await q("list", { account: "99" }, 401);
  await call("/queue", { account: "42", action: "list" }, "f".repeat(72), 401);
  const due = Date.now() + 60000;
  const { post } = await q("schedule", { text: "first", due });
  await q("schedule", { text: "first", due }, 400);
  await q("disconnect", {}, 400);
  await q("cancel", { id: post.id });
  assert.equal((await q("list")).posts.length, 0);
  const { post: pending } = await q("schedule", { text: "second", due });
  await q("schedule", {
    id: pending.id,
    text: "edited",
    due: Date.now() + 400,
  });
  for (let n = 0; n < 30 && !sent.length; n++)
    await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(sent, ["edited"]);
  assert.equal(grants, 2);
  assert.equal((await q("list")).posts[0].remote, "777");
  await q("cancel", { id: pending.id }, 400);
  assert.equal((await q("now", { text: "unknown" })).post.status, "uncertain");
  await q("now", { text: "unknown" }, 400);
  assert.deepEqual(sent, ["edited", "unknown"]);
  await q("disconnect");
  await q("list", {}, 401);
});
