import { test } from "node:test";
import assert from "node:assert/strict";
import { boostQuietSpeech, pauseDetector, spokenReply } from "../src/client/lib/talk";

test("silence and isolated taps never trigger submission", () => {
  const paused = pauseDetector();
  for (let t = 40; t < 60000; t += 40) {
    assert.equal(paused(t % 800 === 0 ? 0.1 : 0.002, t), false);
  }
});

test("a mid-sentence hesitation resets the pause timer when speech resumes", () => {
  const paused = pauseDetector();
  for (let t = 40; t < 1800; t += 40) {
    assert.equal(paused(t <= 400 || t === 1000 ? 0.03 : 0, t), false);
  }
  assert.equal(paused(0, 1800), true);
});

test("spoken replies omit code, visual boards and link targets and limit long answers", () => {
  assert.equal(spokenReply("## See [changes](https://example.org)\n```bldy-visual\n{}\n```"), "See changes");
  assert.equal(spokenReply("```js\ncode\n```"), "You can see the reply in the chat.");
  assert.match(spokenReply("Hello. ".repeat(200)), /rest is in the chat\.$/);
});

test("quiet speech below the old meter cutoff still ends after a pause", () => {
  const paused = pauseDetector();
  let sent = false;
  for (let t = 40; t <= 2400; t += 40) {
    sent ||= paused(t > 400 && t <= 960 ? 0.004 : 0.0005, t);
  }
  assert.equal(sent, true);
});

test("steady room noise above the old cutoff does not mask the pause", () => {
  const paused = pauseDetector();
  let sent = false;
  for (let t = 40; t <= 3000; t += 40) {
    const ready = paused(t > 800 && t <= 1560 ? 0.06 : 0.015, t);
    if (t < 2360) assert.equal(ready, false);
    sent ||= ready;
  }
  assert.equal(sent, true);
});

test("soft speech on a low-output microphone triggers after 800 ms of quiet", () => {
  const paused = pauseDetector();
  for (let t = 40; t < 1800; t += 40) {
    assert.equal(paused(t > 400 && t <= 1000 ? 0.00055 : 0.00015, t), false);
  }
  assert.equal(paused(0.00015, 1800), true);
});

test("low fluctuating room noise stays below the adaptive speech threshold", () => {
  const paused = pauseDetector();
  for (let t = 40; t < 5000; t += 40) {
    assert.equal(paused(0.0006 + 0.00008 * Math.sin(t), t), false);
  }
});

test("Talk boosts quiet clips without changing silence, loud speech or the original buffer", () => {
  const soft = Float32Array.of(-0.001, 0, 0.001);
  assert.deepEqual(boostQuietSpeech(soft), Float32Array.of(-0.008, 0, 0.008));
  assert.deepEqual(soft, Float32Array.of(-0.001, 0, 0.001));
  const loud = Float32Array.of(0.9, -0.4);
  assert.equal(boostQuietSpeech(loud), loud);
  assert.deepEqual(boostQuietSpeech(new Float32Array(4)), new Float32Array(4));
  assert.deepEqual(boostQuietSpeech(Float32Array.of(0.1)), Float32Array.of(0.15));
});
