import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { HarnessDb } from "../src/server/db.js";
import { XQueue } from "../src/server/xSchedule.js";
import { credentials, scopes, XSignIn } from "../src/server/xOAuth.js";
import { TwitterApi } from "twitter-api-v2";

test("Native X sign-in binds a one-use state to the local port, keeps PKCE secret and handles denial", async (t) => {
  const store = new HarnessDb(":memory:");
  const queue = new XQueue(store);
  let saved = "";
  const mock = {
    async exchange({ clientId }: { clientId: string }, code: string) {
      assert.equal(code, "mockCode");
      return {
        user: { id: "123", username: "mock" },
        tokens: {
          clientId,
          accessToken: "hiddenAccess",
          refreshToken: "hiddenRefresh",
          expires: Date.now() + 900000,
        },
      };
    },
    async save(id: string, tokens: { refreshToken: string }) {
      assert.equal(id, "123");
      saved = tokens.refreshToken;
    },
  };
  const server = express()
    .use(express.json())
    .use("/api/spruce/x", queue.router(mock))
    .listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", () => resolve(true)));
  t.after(() => {
    server.close();
    store.close();
  });
  const origin = "http://127.0.0.1:" + (server.address() as any).port;
  const url = origin + "/api/spruce/x";
  const post = (body: object) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(body),
    });
  const clientId = "publicClientId";
  const { callback } = await (await fetch(url)).json();
  assert.equal(callback, url + "/callback");
  assert.equal(
    (await post({ action: "oauthStart", clientId: "" })).status,
    400,
  );
  const start = await (await post({ action: "oauthStart", clientId })).json();
  assert.deepEqual(Object.keys(start).sort(), ["ticket", "url"]);
  const auth = new URL(start.url);
  assert.equal(auth.origin, "https://x.com");
  assert.equal(auth.searchParams.get("redirect_uri"), callback);
  assert.equal(auth.searchParams.get("client_id"), clientId);
  assert.equal(
    auth.searchParams.get("code_challenge_method")?.toLowerCase(),
    "s256",
  );
  assert.ok(auth.searchParams.get("code_challenge"));
  assert.equal(auth.searchParams.get("scope"), scopes.join(" "));
  const state = auth.searchParams.get("state");
  assert.ok(state);
  assert.equal((await fetch(callback + "?state=bogus")).status, 400);
  assert.match(
    await (
      await fetch(callback + "?error=access_denied&state=" + state)
    ).text(),
    /cancelled/,
  );
  assert.equal((await fetch(callback + "?state=" + state)).status, 400);
  const status = await (
    await post({ action: "oauthStatus", ticket: start.ticket })
  ).json();
  assert.equal(status.result.ok, false);
  assert.equal(queue.account(), null);
  const second = await (await post({ action: "oauthStart", clientId })).json();
  const nextState = new URL(second.url).searchParams.get("state");
  assert.match(
    await (await fetch(callback + "?code=mockCode&state=" + nextState)).text(),
    /Connected @mock/,
  );
  assert.equal(saved, "hiddenRefresh");
  assert.equal(queue.account()?.id, "123");
  const response = await (await fetch(url)).text();
  assert.doesNotMatch(response, /hiddenAccess|hiddenRefresh|mockCode/);
  assert.equal(JSON.parse(response).clientId, clientId);
  const grant = {
    client: new TwitterApi("mock"),
    accessToken: "access",
    refreshToken: "refresh",
    scope: scopes,
    expiresIn: 7200,
  };
  assert.throws(() =>
    credentials(clientId, { ...grant, scope: ["tweet.read"] }),
  );
  assert.throws(() =>
    credentials(clientId, { ...grant, refreshToken: undefined }),
  );
  assert.equal(credentials(clientId, grant).refreshToken, "refresh");
});

test("Sign-in expires after ten minutes", (t) => {
  const flow = new XSignIn();
  const now = Date.now();
  const link = flow.start(
    "publicClientId",
    "http://127.0.0.1:4317/api/spruce/x/callback",
    null,
    false,
  );
  t.mock.method(Date, "now", () => now + 610000);
  assert.equal(flow.take(new URL(link.url).searchParams.get("state")!), null);
});
