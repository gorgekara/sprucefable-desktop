const redirect = "https://x.sprucefable.com/callback";
const enc = new TextEncoder();
const headers = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};
const json = (value, status = 200) => Response.json(value, { headers, status });
const fail = (error, status = 400) => json({ error }, status);
const uid = (id) => typeof id === "string" && /^\d{1,24}$/.test(id);
async function digest(value) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value))),
  ).join(".");
}
async function xRequest(path, init) {
  return fetch("https://api.x.com/2/" + path, {
    ...init,
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
  });
}
async function grant(env, fields) {
  const result = await xRequest("oauth2/token", {
    method: "POST",
    body: new URLSearchParams({ ...fields, client_id: env.CLIENT_ID }),
  });
  if (!result.ok) throw Error();
  const { access_token, refresh_token, expires_in, scope } =
    await result.json();
  if (
    !access_token ||
    !refresh_token ||
    !(expires_in > 0) ||
    !["users.read", "tweet.read", "tweet.write", "offline.access"].every((s) =>
      scope?.split(" ").includes(s),
    )
  )
    throw Error();
  return {
    access_token,
    refresh_token,
    expires: Date.now() + expires_in * 1000,
  };
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/health")
      return json({
        configured: !!(env.CLIENT_ID && env.DATA_KEY),
        clientId: env.DATA_KEY ? env.CLIENT_ID : null,
      });
    if (url.pathname === "/callback" && req.method === "GET") {
      const state = url.searchParams.get("state") || "";
      const port = Number(state.split(".")[0]);
      if (
        !/^\d{4,5}\.[a-f0-9-]{36}$/.test(state) ||
        port < 1024 ||
        port > 65535
      )
        return fail("Invalid callback.");
      const target = new URL(
        "http://127.0.0.1:" + port + "/api/spruce/x/callback",
      );
      target.searchParams.set("state", state);
      const code = url.searchParams.get("code");
      if (code) target.searchParams.set("code", code);
      return new Response(null, {
        status: 302,
        headers: { ...headers, location: target.href },
      });
    }
    if (
      req.method !== "POST" ||
      req.headers.has("origin") ||
      !req.headers.get("content-type")?.startsWith("application/json")
    )
      return fail("Invalid request.", 403);
    if (!env.CLIENT_ID || !env.DATA_KEY)
      return fail("Sign-in is not configured.", 503);
    if (Number(req.headers.get("content-length") ?? Infinity) > 12000)
      return fail("Request too large.", 413);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return fail("Invalid request.");
    const account = (id) => env.ACCOUNTS.get(env.ACCOUNTS.idFromName(id));
    try {
      if (url.pathname === "/exchange") {
        if (
          !(
            await env.LOGIN_LIMIT.limit({
              key: req.headers.get("cf-connecting-ip") || "local",
            })
          ).success
        )
          return fail("Try later.", 429);
        if (
          typeof body.code !== "string" ||
          typeof body.verifier !== "string" ||
          !/^[\w.~-]{43,128}$/.test(body.verifier)
        )
          return fail("Invalid authorization.");
        const tokens = await grant(env, {
          code: body.code,
          code_verifier: body.verifier,
          redirect_uri: redirect,
          grant_type: "authorization_code",
        });
        const me = await xRequest("users/me", {
          headers: { authorization: "Bearer " + tokens.access_token },
        });
        if (!me.ok) return fail("Could not verify X account.", 403);
        const { data } = await me.json();
        if (
          !uid(data?.id) ||
          !/^\w{1,32}$/.test(data.username) ||
          (body.expected && body.expected !== data.id)
        )
          return fail("Check the X account.", 403);
        if (Array.isArray(body.local) && body.local.includes(data.id))
          return fail("Disconnect the local account first.", 409);
        const user = { id: data.id, username: data.username, cloud: true };
        const key = crypto.randomUUID() + crypto.randomUUID();
        const saved = await account(user.id).fetch("https://internal/connect", {
          method: "POST",
          body: JSON.stringify({ user, tokens, hash: await digest(key) }),
        });
        return saved.ok
          ? json({ user, key })
          : fail("Cannot save authorization.", 503);
      }
      if (
        url.pathname !== "/queue" ||
        !uid(body.account) ||
        !/^Bearer [a-f0-9-]{72}$/.test(req.headers.get("authorization") || "")
      )
        return fail("Authentication required.", 401);
      const hash = await digest(req.headers.get("authorization").slice(7));
      return await account(body.account).fetch("https://internal/queue", {
        method: "POST",
        body: JSON.stringify({ body, hash }),
      });
    } catch {
      return fail(
        "X service unavailable. Check your account before retrying.",
        503,
      );
    }
  },
};

// A single serialized account owns both its refresh token and delivery claims.
export class Account {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
    this.identity = enc.encode(ctx.id.toString());
    this.tail = Promise.resolve();
  }
  exclusive(fn) {
    const p = this.tail.then(fn);
    this.tail = p.catch(() => {});
    return p;
  }
  async key() {
    return crypto.subtle.importKey(
      "raw",
      Uint8Array.from(atob(this.env.DATA_KEY), (c) => c.charCodeAt(0)),
      "AES-GCM",
      false,
      ["encrypt", "decrypt"],
    );
  }
  async load() {
    const row = await this.storage.get("state");
    if (!row) return null;
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: row.iv, additionalData: this.identity },
      await this.key(),
      row.data,
    );
    return JSON.parse(new TextDecoder().decode(plain));
  }
  async save(s) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: this.identity },
      await this.key(),
      enc.encode(JSON.stringify(s)),
    );
    const at = Math.min(
      ...s.posts.map((p) =>
        p.status === "scheduled"
          ? p.due
          : p.status === "publishing"
            ? p.claimed + 90000
            : Infinity,
      ),
    );
    await this.storage.transaction(async (tx) => {
      await tx.put("state", { iv, data });
      if (Number.isFinite(at))
        await tx.setAlarm(Math.max(Date.now() + 100, at));
      else await tx.deleteAlarm();
    });
  }
  async auth(s) {
    if (s.tokens.expires < Date.now() + 60000) {
      s.tokens = await grant(this.env, {
        grant_type: "refresh_token",
        refresh_token: s.tokens.refresh_token,
      });
      await this.save(s);
    }
    return { authorization: "Bearer " + s.tokens.access_token };
  }
  async deliver(s, p) {
    const now = Date.now();
    s.attempts = (s.attempts || []).filter((time) => time > now - 86400000);
    if (s.attempts.length >= 25) {
      p.status = "failed";
      p.error = "Cloud posting limit reached. Reschedule later.";
      return this.save(s);
    }
    s.attempts.push(now);
    p.status = "publishing";
    p.claimed = now;
    await this.save(s);
    let sending = false;
    try {
      const auth = await this.auth(s);
      sending = true;
      const r = await xRequest("tweets", {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ text: p.text }),
      });
      if (r.status >= 400 && r.status < 500 && r.status !== 408) {
        p.status = "failed";
        p.error =
          "X rejected this post (" +
          r.status +
          "). Check access, credits and content.";
      } else {
        if (!r.ok) throw Error();
        const { data } = await r.json();
        if (!uid(data?.id)) throw Error();
        p.remote = data.id;
        p.status = "published";
      }
    } catch {
      p.status = sending ? "uncertain" : "failed";
      p.error = sending
        ? "Delivery unconfirmed. Check X before posting again."
        : "Reconnect X before rescheduling.";
    }
    await this.save(s);
  }
  alarm() {
    return this.exclusive(async () => {
      const s = await this.load();
      if (!s) return;
      const now = Date.now();
      for (const p of s.posts) {
        if (p.status === "publishing" && p.claimed <= now - 90000) {
          p.status = "uncertain";
          p.error = "Check X before posting again.";
        }
        if (p.status === "scheduled" && p.due < now - 600000) {
          p.status = "missed";
          p.error = "Missed the posting window.";
        }
      }
      const due = s.posts
        .filter((p) => p.status === "scheduled" && p.due <= now)
        .sort((a, b) => a.due - b.due)[0];
      if (due) await this.deliver(s, due);
      else await this.save(s);
    });
  }
  fetch(req) {
    return this.exclusive(async () => {
      const { body, hash, user, tokens } = await req.json();
      const s = await this.load();
      if (new URL(req.url).pathname === "/connect") {
        await this.save({
          user,
          tokens,
          hash,
          posts: s?.posts ?? [],
          reads: s?.reads ?? 0,
          attempts: s?.attempts ?? [],
        });
        return json({ ok: true });
      }
      if (!s || s.hash !== hash || s.user.id !== body.account)
        return fail("Reconnect your X account.", 401);
      const { action, id, text, due } = body;
      if (action === "disconnect") {
        if (s.posts.some((p) => ["scheduled", "publishing"].includes(p.status)))
          return fail("Cancel pending posts before disconnecting.");
        await this.storage.deleteAlarm();
        await this.storage.delete("state");
        return json({ ok: true });
      }
      if (action === "history") {
        if (s.reads > Date.now() - 60000)
          return fail("Wait a minute before checking again.", 429);
        s.reads = Date.now();
        await this.save(s);
        const r = await xRequest(
          "users/" +
            s.user.id +
            "/tweets?max_results=25&exclude=retweets,replies&tweet.fields=referenced_tweets",
          { headers: await this.auth(s) },
        );
        if (!r.ok) return fail("Could not read X posts.", 403);
        const { data = [] } = await r.json();
        return json({
          posts: data
            .filter((p) => !p.referenced_tweets?.length)
            .map((p) => p.text)
            .filter((t) => t && t.length <= 1000)
            .slice(0, 20),
        });
      }
      const old = s.posts.find((p) => p.id === id);
      if (
        id !== undefined &&
        (!old || !["scheduled", "failed", "missed"].includes(old.status))
      )
        return fail("Refresh the schedule. This post is no longer editable.");
      if (action === "cancel" && old) {
        s.posts = s.posts.filter((p) => p !== old);
        await this.save(s);
      } else if (action === "schedule" || action === "now") {
        const now = Date.now();
        if (
          typeof text !== "string" ||
          !text.trim() ||
          enc.encode(JSON.stringify(text)).length > 1800
        )
          return fail("Invalid post.");
        if (
          action === "schedule" &&
          (!Number.isSafeInteger(due) || due <= now || due > 8640000000000000)
        )
          return fail("Choose a future time.");
        if (
          s.posts.some(
            (p) =>
              p !== old &&
              p.text === text &&
              ["scheduled", "publishing", "published", "uncertain"].includes(
                p.status,
              ),
          )
        )
          return fail("Already queued or sent. Check X before posting again.");
        if (
          action === "now" &&
          s.attempts.filter((time) => time > now - 86400000).length >= 25
        )
          return fail("Daily post limit reached.");
        if (!old && s.posts.length >= 40) {
          const first = s.posts.findIndex((p) => p.status === "published");
          if (first < 0)
            return fail("Queue full. Remove a pending post first.");
          s.posts.splice(first, 1);
        }
        const post = {
          id: id ?? crypto.randomUUID(),
          account: s.user.id,
          username: s.user.username,
          text,
          due: action === "now" ? now : due,
          status: "scheduled",
          error: null,
          remote: null,
        };
        if (old) s.posts.splice(s.posts.indexOf(old), 1);
        s.posts.push(post);
        if (action === "now") await this.deliver(s, post);
        else await this.save(s);
        return json({ post, posts: s.posts });
      } else if (action !== "list") return fail("Unknown action.");
      return json({ posts: s.posts });
    });
  }
}
