import assert from "node:assert/strict";
import { test } from "node:test";
import { api } from "../src/client/lib/api";
import { playTalkReply, speechChunks } from "../src/client/lib/talkPlayback";

test("long replies preserve words within Kokoro's request limit", () => {
  const text = "This is a test. ".repeat(50).trim();
  const parts = speechChunks(text);
  assert.equal(parts.join(" "), text);
  assert.ok(parts.every(p => p.length <= 260 && p.endsWith(".")));
  assert.deepEqual(speechChunks("a".repeat(261)).map(p => p.length), [260, 1]);
});

test("Kokoro uses the saved voice, plays in order and stops on cancellation", async t => {
  const clips: Clip[] = [];
  class Clip {
    stopped = false;
    onended: (() => void) | null = null;
    async play() { clips.push(this); }
    pause() { this.stopped = true; }
    removeAttribute() {}
  }
  Object.assign(globalThis, { Audio: Clip });
  t.after(() => { Reflect.deleteProperty(globalThis, "Audio"); });
  const calls: string[] = [];
  t.mock.method(api, "previewUatVoice", async (voice: string | undefined, signal: AbortSignal, text: string) => {
    assert.equal(voice, undefined);
    assert.equal(signal.aborted, false);
    calls.push(text);
    return new Blob([text]);
  });
  const controller = new AbortController();
  const text = "The next sentence is a little longer. ".repeat(18).trim();
  const playing = playTalkReply(text, "en-US", controller.signal);
  await t.waitFor(() => assert.equal(clips.length, 1));
  assert.equal(calls.length, 2);
  clips[0].onended!();
  await t.waitFor(() => assert.equal(clips.length, 2));
  assert.equal(clips[0].stopped, true);
  controller.abort();
  await playing;
  assert.equal(clips[1].stopped, true);
  assert.equal(clips.length, 2);
  assert.deepEqual(calls, speechChunks(text).slice(0, 3));
});
