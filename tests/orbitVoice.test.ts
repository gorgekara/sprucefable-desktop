import { orbitRouter } from "../src/server/orbitX.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { HarnessDb } from "../src/server/db.js";
import { ExpertStore } from "../src/server/experts/store.js";
import { spruceRouter } from "../src/server/routes/spruce.js";
import type { AgentProvider } from "../src/server/providers/types.js";
import { XQueue } from "../src/server/xSchedule.js";

test("X DM reads the active account's Orbit voice only on send and keeps it out of history", async (t) => {
  const db = new HarnessDb(":memory:");
  db.setSetting("spruce.x.account", JSON.stringify({ id: "7", username: "mock" }));
  db.setSetting("spruce.x.voice.7", JSON.stringify({ tone: "obsolete local tone" }));
  const prompts: string[] = [];
  const provider = {
    async runHeadlessPrompt({ prompt }: { prompt: string }) {
      prompts.push(prompt);
      return { text: "Here's a draft.", usage: null };
    },
  } as unknown as AgentProvider;
  const queue = new XQueue(db);
  const handles: (string | undefined)[] = [];
  queue.orbit.voicePrompt = async handle => {
    handles.push(handle);
    return "private Orbit style";
  };
  const server = express()
    .use(express.json())
    .use(spruceRouter(db, new ExpertStore(db), provider, [provider], queue))
    .listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    db.close();
  });
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port;
  const id = "dm:x-growth";
  const read = () => fetch(url + "?room=" + id).then(r => r.text());
  await read();
  assert.deepEqual(handles, []);
  const response = await fetch(url, {
    method: "POST",
    headers: { Origin: url, "Content-Type": "application/json" },
    body: JSON.stringify({ id, action: "send", text: "Draft an X post", orbitHandle: "other" }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(handles, ["mock"]);
  assert.match(prompts[0], /private Orbit style/);
  assert.match(prompts[0], /01\. Absurdly specific demo/);
  assert.match(prompts[0], /30\. Daily until it happens/);
  assert.match(prompts[0], /one separate x-post block/);
  assert.doesNotMatch(await read(), /Absurdly specific demo/);
  assert.doesNotMatch(prompts[0], /obsolete local tone/);
  assert.doesNotMatch(await read(), /private Orbit style/);
});


test("Orbit-only drafting uses the sole account, rejects mismatches and tolerates outages", async () => {
  const calls: string[] = [];
  let account = "@solo";
  const orbit = orbitRouter(async () => ({
    getPassword: async () => JSON.stringify({ access: "token", expires: Date.now() + 600000 }),
    setPassword: async () => {},
    deleteCredential: async () => {},
  }), async (_, init) => {
    const { id, params } = JSON.parse(String(init?.body));
    calls.push(params.name);
    if (!account) throw Error("offline");
    const data = params.name === "list_accounts"
      ? { accounts: [{ handle: "solo" }], plan_active: true }
      : { account, voice: "conversational" };
    return Response.json({ id, result: { content: [{ text: JSON.stringify(data) }] } });
  });
  assert.match(await orbit.voicePrompt(), /conversational/);
  assert.deepEqual(calls, ["list_accounts", "get_voice"]);
  assert.match(await orbit.voicePrompt("different"), /No Orbit X voice/);
  account = "@other";
  assert.match(await orbit.voicePrompt(), /No Orbit X voice/);
  account = "";
  assert.match(await orbit.voicePrompt(), /No Orbit X voice/);
});

test("card and drafting share account checks and never read the queue", async t => {
  let active: string | undefined = "mock";
  let account = "@mock";
  let voice: unknown = {tone:"Direct", examples:["One","Two"], token:"private-marker"};
  const calls: string[] = [];
  const router = orbitRouter(async () => ({
    getPassword: async () => JSON.stringify({ access:"secret",expires:Date.now()+600000 }),
    setPassword: async () => {}, deleteCredential: async () => {},
  }), async (_,init) => {
    const {id,params} = JSON.parse(String(init?.body));
    calls.push(params.name);
    const data = params.name === "list_accounts"
      ? {accounts:[{handle:"mock"},{handle:"other"}]}
      : {account,voice,access_token:"private-marker"};
    return Response.json({id,result:{content:[{text:JSON.stringify(data)}]}});
  }, () => active);
  const server = express().use(express.json()).use(router).listen(0,"127.0.0.1");
  t.after(() => { server.close(); });
  await new Promise(resolve => server.once("listening",resolve));
  const url = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port;
  const card = async (handle?: string) => {
    const result = await fetch(url,{method:"POST", headers:{Origin:url,"Content-Type":"application/json"},
      body:JSON.stringify({action:"voice",handle})});
    assert.equal(result.headers.get("cache-control"),"no-store");
    return result.json();
  };
  const data = await card("other");
  assert.equal(data.handle,"mock");
  assert.deepEqual(data.fields.map((f: {text:string}) => f.text),["Direct","One","Two"]);
  assert.doesNotMatch(JSON.stringify(data), /private-marker/);
  const prompt = await router.voicePrompt("other");
  assert.match(prompt,/Direct/);
  assert.doesNotMatch(prompt,/private-marker/);
  account = "@other";
  assert.equal((await card()).status,"unmatched");
  assert.match(await router.voicePrompt(),/No Orbit X voice/);
  account = "@mock";
  voice = null;
  assert.equal((await card()).status,"empty");
  active = undefined;
  assert.equal((await card()).status,"choose");
  assert.ok(calls.every(name => ["list_accounts","get_voice"].includes(name)));
});
