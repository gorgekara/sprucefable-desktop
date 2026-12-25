import { WsHub } from "../src/server/wsHub";
import fs from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import express from "express";
import { WebSocket } from "ws";
import { developerMode } from "../src/server/developerMode";

test("desktop live updates use the existing origin and leave API and built UI available", { timeout: 30000 }, async t => {
  const file = "/src/client/live-test-" + process.pid + ".css";
  fs.writeFileSync("." + file, ".live-test { color: red }", { flag: "wx" });
  t.after(() => fs.unlinkSync("." + file));
  const app = express();
  app.use(express.json());
  const live = developerMode("/Applications/SpruceFable.app/Contents/Resources/server", process.cwd());
  live.install(app);
  app.get("/api/example", (_, res) => res.send("stable"));
  app.get(/^\/(?!api|ws|assets\/).*/, (_, res) => res.type("text/html").send("built"));
  const server = http.createServer(app);

  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { live.stop(); server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const hub = new WsHub(server, { port: address.port, allowedOrigins: new Set([origin]), liveUpgrade: live.upgrade });
  t.after(() => hub.close());
  const toggle = (enabled: boolean, from = origin) => fetch(origin + "/api/developer-mode", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: from, "X-Spruce-Mode": "toggle" },
    body: JSON.stringify({ enabled }),
  });
  const get = async (path: string) => (await fetch(origin + path)).text();
  assert.deepEqual(JSON.parse(await get("/api/developer-mode")), { available: true, enabled: false });
  assert.equal((await toggle(true, "https://example.org")).status, 403);
  assert.equal(await get("/"), "built");
  assert.equal((await toggle(true)).status, 200);
  assert.match(await get("/"), /@vite\/client/);
  const main = await get("/src/client/main.tsx");
  assert.match(main, /react-dom/);
  const dependency = main.match(/"(\/node_modules\/[^"]+react-dom_client[^"]*)"/)?.[1];
  assert.ok(dependency);
  assert.match(await get(dependency), /createRoot/);
  assert.equal((await fetch(origin + "/src/server/index.ts")).headers.get("content-type")?.includes("javascript"), false);
  assert.match(await get("/@react-refresh"), /performReactRefresh/);
  assert.match(await get("/src/client/App.tsx"), /RefreshReg/);
  const client = await get("/@vite/client");
  const envImport = client.match(/import\s+"(\/node_modules\/[^"]+env\.mjs[^"]*)"/)?.[1];
  assert.ok(envImport, "Expected /@vite/client to import env.mjs");
  const envRes = await fetch(origin + envImport);
  assert.equal(envRes.status, 200);
  assert.match(envRes.headers.get("content-type") ?? "", /javascript/);
  const envText = await envRes.text();
  assert.doesNotMatch(envText, /^built$|<html/i);
  const token = client.match(/wsToken = "([^"]+)"/)?.[1];
  assert.ok(token);
  const ws = new WebSocket(origin.replace("http:", "ws:") + "/__desktop_hmr?token=" + token, "vite-hmr", { origin });
  t.after(() => ws.terminate());
  const ready = await new Promise<string>((resolve, reject) => {
    ws.once("message", data => resolve(String(data)));
    ws.once("error", reject);
  });
  assert.equal(JSON.parse(ready).type, "connected");
  assert.match(await get(file), /color: red/);
  const update = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("No CSS update")), 8000);
    ws.on("message", data => {
      const event = JSON.parse(String(data));
      if (event.type === "update" && event.updates.some((item: { path: string }) => item.path === file)) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  fs.writeFileSync("." + file, ".live-test { color: blue }");
  await update;
  assert.match(await get(file), /color: blue/);
  assert.equal(await get("/api/example"), "stable");
  assert.equal((await toggle(false)).status, 200);
  assert.equal(await get("/"), "built");
});
