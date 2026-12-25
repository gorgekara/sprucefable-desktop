import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { LocalVoiceRecorder } from "../src/client/lib/voiceRecorder";
import { api } from "../src/client/lib/api";

test("talk waits for its own reply, releases the mic during speech, and ends on navigation", async t => {
  // React only exports act in its development/test build.
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useTalk } = await import("../src/client/lib/useTalk");
  if (previous === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previous;
  const { window } = parseHTML("<html><body><div></div></body></html>");
  let speech: SpeechSynthesisUtterance | undefined;
  const synth = {
    getVoices: () => [{ localService: true, lang: "en-US" }],
    cancel() {},
    speak(value: SpeechSynthesisUtterance) { speech = value; },
  };
  class Utterance { constructor(public text: string) {} }
  const globals = { window, document: window.document, speechSynthesis: synth,
    SpeechSynthesisUtterance: Utterance, IS_REACT_ACT_ENVIRONMENT: true };
  Object.assign(window, { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance });
  Object.assign(globalThis, globals);
  t.after(() => { for (const key of Object.keys(globals)) Reflect.deleteProperty(globalThis, key); });
  let recording = false;
  let meter: (rms: number, elapsedMs: number) => void;
  t.mock.method(LocalVoiceRecorder.prototype, "start", async (_: unknown, config: { onAudioLevel: typeof meter }) => {
    recording = true;
    meter = config.onAudioLevel;
  });
  t.mock.method(LocalVoiceRecorder.prototype, "cancel", () => { recording = false; });
  t.mock.method(LocalVoiceRecorder.prototype, "stopAndGetPcm16k", async () => {
    recording = false;
    return new Float32Array(16000);
  });
  t.mock.method(LocalVoiceRecorder.prototype, "getSnapshotPcm16k", async () => new Float32Array(12000));
  let fastAvailable = true;
  let regularCalls = 0;
  t.mock.method(api, "transcribePcm16k", async (pcm: Float32Array, _signal: AbortSignal, opts?: {partial: boolean}) => {
    if (!opts?.partial) regularCalls++;
    if (pcm.length === 12000) return { text: "Hel" };
    return { text: opts?.partial && !fastAvailable ? "" : "Hello" };
  });
  let talk!: ReturnType<typeof useTalk>;
  const options: Parameters<typeof useTalk>[0] = {
    scope: "project:new", language: "en", busy: false, blocked: false, messages: [],
    error: text => { if (text) assert.fail(text); },
    send: async (text, created, accepted) => {
      assert.equal(text, "Hello");
      created("project:first");
      accepted("reply");
      return true;
    },
  };
  function Harness() { talk = useTalk({ ...options }); return null; }
  const root = createRoot(window.document.querySelector("div")!);
  const render = () => act(async () => root.render(createElement(Harness)));
  await render();
  await act(async () => talk.open());
  assert.equal(recording, true);
  await act(async () => {
    for (let now = 40; now <= 800; now += 40) meter(0.004, now);
  });
  assert.equal(talk.transcript, "Hel");
  assert.equal(talk.phase, "Listening");
  await act(async () => {
    for (let now = 840; now <= 1600; now += 40) meter(0, now);
  });
  assert.equal(recording, false);
  assert.equal(regularCalls, 0);
  fastAvailable = false;
  options.scope = "project:first";
  options.messages = [{ id: "old", role: "assistant", content: "Old", status: "done" }] as typeof options.messages;
  await render();
  assert.equal(talk.phase, "Waiting for reply");
  options.messages = [{ ...options.messages[0], id: "reply", content: "Welcome" }];
  await render();
  assert.equal(speech?.text, "Welcome");
  assert.equal(recording, false);
  await act(async () => {
    speech!.onend!(new window.Event("end") as SpeechSynthesisEvent);
    await new Promise(resolve => setTimeout(resolve, 330));
  });
  assert.equal(recording, true);
  // Manual send works even if the input never falls silent.
  options.messages = [];
  await render();
  await act(async () => {
    for (let now = 40; now <= 2000; now += 40) meter(0.015, now);
    talk.sendNow();
  });
  assert.equal(recording, false);
  assert.equal(talk.phase, "Waiting for reply");
  assert.equal(regularCalls, 1);
  await act(async () => talk.end());
  await act(async () => talk.open());
  assert.equal(recording, true);
  options.scope = "project:other";
  await render();
  assert.equal(talk.phase, null);
  assert.equal(recording, false);
  await act(async () => root.unmount());
});
