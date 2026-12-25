import { test } from "node:test";
import assert from "node:assert/strict";
import { expertGuidance } from "../src/server/experts/expertGuidance.js";
import { designGuidance } from "../src/server/experts/designGuidance.js";

test("only the X specialist receives the 30 hook patterns in swipe-file order", () => {
  const guide = expertGuidance("x-growth");
  const hooks = [...guide.matchAll(/^(\d{2})\. (.+?) — /gm)];
  assert.deepEqual(hooks.map(h => Number(h[1])), Array.from({length: 30}, (_, i) => i + 1));
  assert.equal(new Set(hooks.map(h => h[2])).size, 30);
  assert.match(guide, /Vary formats across a batch/);
  assert.match(guide, /Never invent metrics/);
  assert.match(guide, /Skip hooks for scheduling existing copy/);
  assert.equal(expertGuidance("copywriter"), "");
  assert.equal(expertGuidance("ui-ux-design"), designGuidance("ui-ux-design"));
});
