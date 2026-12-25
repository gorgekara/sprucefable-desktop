import assert from "node:assert/strict";
import { test } from "node:test";
import { api, apiRequest, connectWs } from "../src/client/lib/api";

test("cancelled searches never start or stop reading an unfinished response", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (_url, { signal }) => ({
    text: () => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  }));
  const controller = new AbortController();
  const search = () => api.searchGlobal("draft", 14, controller.signal);
  const pending = search();
  await Promise.resolve();
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(search(), { name: "AbortError" });
  assert.equal(fetch.mock.callCount(), 1);
});

test("the local server timeout includes a stalled response body", {timeout: 1500}, async t => {
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => ({
    text: () => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  }));
  await assert.rejects(apiRequest("/api/search", {timeoutMs: 10}), /Request timed out/);
});

test("late close from an old connection cannot disable wake recovery", t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    onclose?: () => void;
    constructor() { sockets.push(this); }
    close() {}
    send() {}
  }
  const saved = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeSocket,
    window: Object.assign(new EventTarget(), {location: new URL("http://localhost")}),
    document: new EventTarget(),
  });
  const handle = connectWs(() => {});
  t.after(() => {
    handle.close();
    globalThis.WebSocket = saved;
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  handle.reconnectNow();
  window.dispatchEvent(new Event("online"));
  sockets[0].onclose!();
  t.mock.timers.tick(2500);
  assert.equal(sockets.length, 3);
  handle.close();
  t.mock.timers.tick(10000);
  assert.equal(sockets.length, 3);
});
