import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessDb } from "../src/server/db.js";
import { ExpertStore } from "../src/server/experts/store.js";
import { spruceRouter } from "../src/server/routes/spruce.js";
import type { AgentProvider } from "../src/server/providers/types.js";

test("Spruce persists private chats, retrieves older references and gates invitations", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "spruce-test-"));
  const original = process.env.BLDY_DATA_DIR;
  process.env.BLDY_DATA_DIR = dir;
  const prompts: string[] = [];
  const imageInputs: string[] = [];
  const provider = {
    async runHeadlessPrompt({
      prompt,
      images,
    }: import("../src/server/providers/types.js").HeadlessPromptOptions) {
      if (images?.length) imageInputs.push(images[0].data);
      prompts.push(prompt);
      return {
        text: prompt.startsWith("You are @web-frontend")
          ? "Check spacing [ask:ui-ux-design]"
          : "Need assistance [invite:backend-data]",
        usage: null,
      };
    },
  } as AgentProvider;
  let db = new HarnessDb();
  let router = spruceRouter(db, new ExpertStore(db), provider);
  const server = express()
    .use(express.json())
    .use((req, res, next) => router(req, res, next))
    .listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    db.close();
    if (original) process.env.BLDY_DATA_DIR = original;
    else delete process.env.BLDY_DATA_DIR;
    rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.once("listening", () => resolve(true)));
  const url = "http://127.0.0.1:" + (server.address() as any).port;
  const get = (room: string) =>
    fetch(url + "?room=" + room).then((r) => r.json());
  async function post(body: object, status = 200) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, status);
    return r.json();
  }
  const id = "dm:project-manager";
  assert.equal((await get(id)).rooms.length, 3);
  await post({ action: "send", id, text: "Private kiwi 742" });
  await post({ action: "show", slug: "project-manager", visible: false });
  db.close();
  db = new HarnessDb();
  router = spruceRouter(db, new ExpertStore(db), provider);
  assert.equal((await get(id)).rooms.length, 2);
  await post({ action: "show", slug: "project-manager", visible: true });
  assert.equal((await get(id)).posts[0].content, "Private kiwi 742");
  for (let i = 0; i < 41; i++)
    db.db
      .prepare("INSERT INTO spruce_posts(room,content,time) VALUES(?,?,?)")
      .run(id, "unrelated", Date.now());
  await post({ action: "send", id, text: "Recall kiwi" });
  assert.match(prompts.at(-1)!, /742/);
  const create = {
    action: "create",
    name: "design",
    members: ["web-frontend", "ui-ux-design"],
  };
  const channel = (await post(create)).id;
  await post(create, 400);
  await post({ action: "send", id: channel, text: "@web-frontend Review" });
  const result = await get(channel);
  assert.equal(result.posts.length, 3);
  const reaction = {
    action: "reaction",
    id: channel,
    postId: result.posts[1].id,
    emoji: "👍",
    active: true,
  };
  const reactions = async () => (await get(channel)).posts[1].reactions ?? [];
  await post({ ...reaction, id }, 404);
  await post({ ...reaction, emoji: "bad" }, 400);
  await post(reaction);
  await post(reaction);
  assert.deepEqual(await reactions(), ["👍"]);
  await post({ ...reaction, emoji: "👎" });
  await post({ ...reaction, emoji: "😂" });
  assert.deepEqual(await reactions(), ["👎", "😂"]);
  await post({ ...reaction, emoji: "👎", active: false });
  assert.deepEqual(await reactions(), ["😂"]);
  assert.match(prompts.at(-1)!, /Check spacing/);
  assert.doesNotMatch(prompts.at(-1)!, /742/);
  assert.equal(result.posts[2].invite, "backend-data");
  assert.equal(
    result.rooms.find((r: any) => r.id === channel).members.length,
    2,
  );
  await post({ action: "invite", id: channel, slug: "backend-data" });
  assert.equal(
    (await get(channel)).rooms.find((r: any) => r.id === channel).members
      .length,
    3,
  );
  await post({ action: "invite", id, slug: "backend-data" }, 400);

  async function upload(parts: [string, Blob][]) {
    const form = new FormData();
    form.append("action", "send");
    form.append("id", id);
    form.append("text", "");
    for (const [name, data] of parts) form.append("files", data, name);
    return fetch(url, { method: "POST", body: form });
  }
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const sent = await upload([
    ["brief.txt", new Blob(["File test 289"])],
    ["pixel.png", new Blob([Buffer.from(png, "base64")])],
    ["spec.pdf", new Blob([samplePDF()])],
  ]);
  assert.equal(sent.status, 200, await sent.text());
  assert.equal(imageInputs[0], png);
  assert.match(prompts.at(-1)!, /File test 289/);
  assert.match(prompts.at(-1)!, /PDF check/);
  db.close();
  db = new HarnessDb();
  router = spruceRouter(db, new ExpertStore(db), provider);
  assert.deepEqual(await reactions(), ["😂"]);
  const saved = await get(id);
  const files = saved.posts.at(-2).files;
  assert.equal(files.length, 3);
  const path = url + "/files/" + files[0].id + "?room=";
  assert.equal(await (await fetch(path + id)).text(), "File test 289");
  assert.equal((await fetch(path + channel)).status, 404);
  assert.equal(
    (await upload([["fake.png", new Blob(["not an image"])]])).status,
    400,
  );
  assert.equal(
    (await upload([["bad.txt", new Blob([new Uint8Array([0, 1])])]])).status,
    400,
  );
  assert.equal((await get(id)).posts.length, saved.posts.length);
  await post({ action: "send", id, text: "What about that file?" });
  assert.match(prompts.at(-1)!, /File test 289/);
  await post({ action: "send", id: channel, text: "@web-frontend follow up" });
  assert.doesNotMatch(prompts.at(-1)!, /File test 289/);

  const calls: string[] = [];
  const mock = (id: string, model: string) =>
    ({
      id,
      getCachedStatus: () => ({
        authenticated: true,
        models: [{ value: model }],
      }),
      async runHeadlessPrompt(options: { model?: string }) {
        calls.push(id + "/" + options.model);
        return { text: "Done", usage: null };
      },
    }) as unknown as AgentProvider;
  const providers = [mock("one", "a"), mock("two", "b")];
  router = spruceRouter(db, new ExpertStore(db), provider, providers);
  const models = { $default: "one/a", "ui-ux-design": "two/b" };
  await post({ action: "models", models });
  await post({ action: "models", models: { $default: "one/b" } }, 400);
  await post({ action: "models", models: { missing: "one/a" } }, 400);
  db.close();
  db = new HarnessDb();
  router = spruceRouter(db, new ExpertStore(db), provider, providers);
  assert.deepEqual((await get(id)).models, models);
  await post({
    action: "send",
    id: channel,
    text: "@ui-ux-design @web-frontend review",
  });
  assert.deepEqual(calls, ["one/a", "two/b"]);
  await post({ action: "send", id: "dm:ui-ux-design", text: "review" });
  assert.equal(calls.at(-1), "two/b");
  await post({ action: "models", models: { $default: "one/a" } });
  await post({ action: "send", id: "dm:ui-ux-design", text: "review" });
  assert.equal(calls.at(-1), "one/a");
  await post({ action: "models", models: {} });
  assert.deepEqual((await get(id)).models, {});
});

function samplePDF() {
  const stream = "BT /F1 12 Tf 10 50 Td (PDF check) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n",
    xref = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  });
  return (
    pdf +
    xref +
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
    pdf.length +
    "\n%%EOF"
  );
}
