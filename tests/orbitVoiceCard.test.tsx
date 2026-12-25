import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { OrbitVoiceCard } from "../src/client/components/OrbitVoiceCard";
import { voiceCommand } from "../src/shared/orbitX";

test("read requests show the profile, writing and scheduling requests stay in chat", () => {
  for (const text of ["show my voice", "Can I see my writing voice?", "What's my Orbit X voice?",
    "Show me my voice profile from Orbit X", "what does my voice sound like?", "my voice"])
    assert.equal(voiceCommand(text), true, text);
  for (const text of ["Write this in my voice", "show me a post in my voice", "update my voice",
    "schedule a tweet in my voice", "show my Orbit X schedule"])
    assert.equal(voiceCommand(text), false, text);
});

test("voice card renders profile as text and clears it on disconnected refresh", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  const { document } = window;
  Object.assign(globalThis, {window, document});
  const main = document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    for (const key of ["window","document"]) Reflect.deleteProperty(globalThis,key);
  });
  let connected = true;
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push([url,JSON.parse(init.body)]);
    return Response.json(connected ? {status:"ready",handle:"beta",fields:[
      { label:"Tone", text:"Warm <strong>and brief</strong>" }
    ]} : {status:"disconnected"});
  });
  flushSync(() => root.render(<OrbitVoiceCard initialHandle="beta" select={()=>{}} connect={()=>{}} />));
  await t.waitFor(() => assert.ok(main.querySelector("dd")));
  assert.deepEqual(requests,[["/api/spruce/x/orbit",{action:"voice",handle:"beta"}]]);
  assert.match(main.textContent!,/@beta/);
  assert.equal(main.querySelector("dd")?.textContent,"Warm <strong>and brief</strong>");
  assert.equal(main.querySelector("dd strong"),null);
  connected = false;
  flushSync(() => main.querySelector("button")!.click());
  await t.waitFor(() => assert.match(main.textContent!,/Connect Orbit X/));
  assert.doesNotMatch(main.textContent!,/Warm/);
});
