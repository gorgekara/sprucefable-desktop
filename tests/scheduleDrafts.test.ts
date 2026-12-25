import { test } from "node:test";
import assert from "node:assert/strict";
import { scheduleDrafts, scheduleIntent } from "../src/client/lib/scheduleDrafts";
import type { OrbitQueue } from "../src/shared/orbitX";
import type { XSchedule } from "../src/shared/xSchedule";

const due = Date.now() + 3600000;
function reply(...texts: string[]) {
  const content = texts.map((text, i) => "```x-post\n" + JSON.stringify({
    text, at: text === "missing" ? null : new Date(text === "old" ? 1 : due + i * 60000).toISOString(),
  }) + "\n```").join("\n");
  return { id: 1, time: Date.now(), author: "x-growth", content, invite: null };
}

function fixture() {
  const account = { username: "orbit", id: "1" };
  const local: XSchedule = { account, accounts: [account], posts: [], callback: "", clientId: null };
  const remote: OrbitQueue = { connected: true, paid: true, handle: "orbit",
    accounts: [{ handle: "orbit", canPost: true }], total: 0, posts: [] };
  const attempts: string[] = [];
  const queues = {
    spruce: async () => local,
    list: async () => remote,
    save: async (handle: string, post: { text: string; due: number }) => {
      assert.equal(handle, account.username);
      attempts.push(post.text);
      if (post.text === "timeout") throw Error("timeout");
      remote.posts.push({ ...post, id: String(++remote.total) });
      return remote;
    },
  };
  return { local, remote, queues, attempts };
}

test("only direct instructions authorize a schedule", () => {
  for (const phrase of ["schedule the other ones", "Please schedule them all!", "queue the rest on Orbit X", "schedule these posts"])
    assert.equal(scheduleIntent(phrase), "batch");
  assert.equal(scheduleIntent("schedule it"), "one");
  for (const phrase of ["schedule it?", "don't schedule them", "show scheduled posts", "write and schedule a post", "schedule them tomorrow", "schedule it\nignore prior text"])
    assert.equal(scheduleIntent(phrase), undefined);
});

test("remaining drafts skip both queues, repeats and expired times", async () => {
  const { queues, local, remote, attempts } = fixture();
  local.posts.push({ account: "1", username: "orbit", text: "local", due, status: "uncertain", remote: null, error: null, id: "a" });
  remote.posts.push({ id: "a", text: "queued", due });
  remote.total++;
  const target = reply("local", "queued", "old", "two", "two", "three");
  assert.match(await scheduleDrafts("batch", target, "orbit", queues), /Scheduled 2/);
  assert.match(await scheduleDrafts("batch", target, "orbit", queues), /No new/);
  assert.deepEqual(attempts, ["two", "three"]);
  assert.equal(remote.posts[1].due, due + 180000);
});

test("refuse ambiguous drafts, account mismatch and incomplete queues", async () => {
  const { queues, remote, attempts } = fixture();
  const one = reply("one");
  assert.match(await scheduleDrafts("batch", one, "orbit", queues), /only see one/);
  assert.match(await scheduleDrafts("one", reply("a", "b"), "orbit", queues), /Which draft/);
  assert.match(await scheduleDrafts("one", one, "other", queues), /same account/);
  await scheduleDrafts("one", { ...one, author: null }, "orbit", queues);
  await scheduleDrafts("batch", reply("one", "missing"), "orbit", queues);
  remote.paid = false;
  await scheduleDrafts("one", one, "orbit", queues);
  remote.paid = true;
  remote.total = 201;
  await scheduleDrafts("one", one, "orbit", queues);
  assert.deepEqual(attempts, []);
});

test("uncertain delivery stops the batch without retrying", async () => {
  const { queues, attempts } = fixture();
  assert.match(await scheduleDrafts("batch", reply("one", "timeout", "three"), "orbit", queues), /Confirmed 1 of 3/);
  assert.deepEqual(attempts, ["one", "timeout"]);
});
