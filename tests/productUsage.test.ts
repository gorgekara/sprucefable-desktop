import assert from "node:assert/strict";
import { test } from "node:test";
import { trackUsage, setUsageSharing, sharesUsage } from "../src/client/lib/productUsage";
import worker from "../usage-cloud/worker";

test("usage is opt-in, content-free, and stops after opt-out", t => {
  const storage = new Map<string,string>();
  Object.assign(globalThis, {window:{localStorage:{
    getItem: storage.get.bind(storage), setItem: storage.set.bind(storage), removeItem: storage.delete.bind(storage),
  }}});
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  const send = t.mock.method(globalThis, "fetch", async () => new Response(null,{status:204}));
  assert.equal(sharesUsage(), false);
  trackUsage("view_chat");
  assert.equal(send.mock.callCount(), 0);
  setUsageSharing(true);
  trackUsage("message_sent");
  trackUsage("private text" as never);
  setUsageSharing(false);
  trackUsage("view_chat");
  assert.equal(send.mock.callCount(), 1);
  const [, options] = send.mock.calls[0].arguments;
  assert.equal(options.body, "message_sent");
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
});

test("collector only records fixed events from loopback and enforces rate limits", async () => {
  const writes: unknown[] = [];
  let success = true;
  const post = async (body: string, origin = "http://127.0.0.1:47319") =>
    (await worker.fetch(new Request("https://usage.sprucefable.com/v1/event", {
      method:"POST", body, headers:{origin,"Content-Length":String(body.length)}
    }), {
      LIMIT:{limit:async () => ({success})},
      EVENTS:{writeDataPoint: data => writes.push(data)}
    })).status;
  assert.equal(await post("view_chat"),204);
  assert.equal(await post("message_sent /my/file"),400);
  assert.equal(await post("view_chat","https://example.com"),403);
  success = false;
  assert.equal(await post("view_chat"),429);
  assert.deepEqual(writes,[{blobs:["view_chat"]}]);
});
