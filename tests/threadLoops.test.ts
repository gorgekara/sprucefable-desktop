import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ThreadLoops } from "../src/server/threadLoops";

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const loops = new ThreadLoops();
  const cancel = t.mock.fn();
  const publish = t.mock.fn();
  const finish: ((ok: boolean) => void)[] = [];
  const start = () => loops.start({
    threadId: "a", goal: "Test", durationMs: 10000, intervalMs: 3000, cancel, publish,
    launch(pass, done) { finish.push(done); return "message-" + pass; },
  });
  start();
  return { start, cancel, publish, finish, loops, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test("passes never overlap and stop cancels only the current message", t => {
  const { loops, finish, tick, cancel, publish } = setup(t);
  tick(4000);
  assert.equal(finish.length, 1);
  finish[0](true);
  tick(1);
  assert.equal(loops.get("a")?.pass, 2);
  const id = loops.get("a")!.id;
  assert.equal(loops.stop("a", id), true);
  assert.equal(loops.stop("a", id), false);
  finish[1](true);
  tick(20000);
  assert.equal(finish.length, 2);
  assert.deepEqual(cancel.mock.calls.map(c => c.arguments), [["message-2"]]);
  assert.deepEqual(publish.mock.calls.at(-1)?.arguments, [[]]);
});

test("stopping between passes prevents restart without aborting other work", t => {
  const { loops, finish, tick, cancel, start } = setup(t);
  const id = loops.get("a")!.id;
  assert.throws(start, /Stop the current/);
  finish[0](true);
  assert.ok(loops.get("a")?.nextRunAt);
  loops.stop("a", id);
  tick(5000);
  assert.equal(finish.length, 1);
  start();
  assert.equal(loops.stop("a", id), false);
  assert.equal(cancel.mock.callCount(), 0);
  finish[1](false);
  tick(20000);
  assert.deepEqual(loops.snapshot(), []);
  assert.equal(finish.length, 2);
});

test("deadline aborts an unfinished pass and ignores late completion", t => {
  const { loops, finish, tick, cancel } = setup(t);
  tick(10000);
  assert.equal(cancel.mock.callCount(), 1);
  finish[0](true);
  tick(3000);
  assert.deepEqual(loops.snapshot(), []);
  assert.equal(finish.length, 1);
});
