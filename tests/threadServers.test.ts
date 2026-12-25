import assert from "node:assert/strict";
import { test } from "node:test";
import { threadServers } from "../src/client/lib/threadServers";
import type { Message, RunningServerItem } from "../src/shared/types";

const servers = (["thread", "workspace", "terminal"] as const).map((source, i) =>
  ({ source, port: 4189 + i, isWebApp: true } as RunningServerItem));
const message = (threadId: string, content: string, title = "") =>
  ({ threadId, role: "assistant", content, toolCalls: [{ title }] } as Message);

test("a website preview stays out of desktop replies even during a thread switch", () => {
  const messages = [message("web", "localhost:4189"), message("app", "Updated the sidebar")];
  assert.deepEqual(threadServers(servers, "app", messages), []);
  assert.deepEqual(threadServers(servers, undefined, messages), []);
  assert.deepEqual(threadServers(servers, "web", messages), [servers[0]]);
});

test("only web servers referenced or launched in this conversation appear", () => {
  const messages = [message("web", "http://127.0.0.1:4190/", "python3 -m http.server 4191")];
  assert.deepEqual(threadServers(servers, "web", messages), servers.slice(1));
  assert.deepEqual(threadServers([{ ...servers[1], isWebApp: false }], "web", messages), []);
});
