import assert from "node:assert/strict";
import test from "node:test";
import { parseLoopRequest } from "../src/shared/loopRequest";

const minute = 60_000;
const standard = {
  goal: "improve desktop stability",
  durationMs: 120 * minute,
  intervalMs: 5 * minute,
};

test("bounded loop commands preserve their goal and parse cadence separately", () => {
  assert.deepEqual(parseLoopRequest("/loop 2h improve desktop stability"), standard);
  assert.deepEqual(parseLoopRequest("/loop every 10m for 2h improve desktop stability"), {
    ...standard, intervalMs: 10 * minute,
  });
  assert.deepEqual(parseLoopRequest(" /LOOP every 1 hr for 1440 minutes: Fix UI  issues. "), {
    goal: "Fix UI  issues.", durationMs: 1440 * minute, intervalMs: 60 * minute,
  });
  assert.deepEqual(parseLoopRequest("/loop 24h check tests"), {
    ...standard, goal: "check tests", durationMs: 1440 * minute,
  });
});

test("direct natural requests use the same time bounds", () => {
  const goal = "i want the desktop app as stable as possible and everything to make sense";
  assert.deepEqual(parseLoopRequest("enter a self improvement loop for 2 hours, " + goal), {
    ...standard, goal,
  });
  assert.deepEqual(parseLoopRequest("Loop for 2 hours improve desktop stability"), standard);
  assert.deepEqual(parseLoopRequest("Enter a self-improvement loop for 120 min: improve desktop stability"), standard);
});

test("malformed explicit commands report a useful error instead of becoming chat", () => {
  for (const prompt of [
    "/loop", "/loop 2h", "/loop 0m run tests", "/loop -1h run tests", "/loop 1.5h run tests",
    "/loop 25h run tests", "/loop 1441m run tests", "/loop 2hoursExtra run tests",
    "/loop every 1m run tests", "/loop every 0m for 2h run tests", "/loop every 3h for 2h run tests",
    "/loop 999999999999999999999h run tests", "/loop every 5m for 2h, ",
  ]) assert.throws(() => parseLoopRequest(prompt), /\/loop/, prompt);
});

test("mentions, examples, vague durations and questions never start natural loops", () => {
  for (const prompt of [
    "How can I loop for 2 hours?", "Can you enter a self improvement loop for 2 hours, run tests?",
    "loop for 2 hours, run tests?", "loop for 2 hours or 3 hours", "loop for 2 hours is an example",
    "loop for 2 hours, what happens next", "loop for 25 hours run tests", "loop for 0m run tests",
    "loop for 2 hours", "loop for 2 hours\nrun tests", "loop for 2 hours, console.log('example')",
    "Use /loop 2h run tests", "`/loop 2h run tests`", "```sh\n/loop 2h run tests\n```",
    "\n    /loop 2h run tests", "    /loop 2h run tests", "/loop.ts", "/looping 2h run tests", "loop for (const item of items)",
  ]) assert.equal(parseLoopRequest(prompt), null, prompt);
});
