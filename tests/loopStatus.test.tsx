import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { parseHTML } from "linkedom";
import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { LoopStatus } from "../src/client/components/LoopStatus";
import type { ThreadLoop } from "../src/shared/types";

const loop: ThreadLoop = {
  id: "a", threadId: "thread", goal: "Improve desktop stability", pass: 2,
  endsAt: "2026-12-23T22:00:00Z", nextRunAt: null,
};

function mount(t: TestContext) {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  return {
    main,
    render(props: Partial<React.ComponentProps<typeof LoopStatus>> = {}) {
      flushSync(() => root.render(<LoopStatus loop={loop} onStop={async () => {}} {...props} />));
    },
    button: () => main.querySelector<HTMLButtonElement>("button")!,
  };
}

test("loop shows current activity, replaces it while waiting and stops counting at the deadline", t => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.parse("2026-12-23T20:59:59Z") });
  const { main, render } = mount(t);
  render({ activity: "Checking startup" });
  assert.match(main.textContent!, /Improve desktop stability/);
  assert.match(main.textContent!, /Pass 2/);
  assert.equal(main.querySelector("[role=timer]")?.textContent, "1:00:01 left");
  assert.equal(main.querySelector("[role=status]")?.textContent, "Checking startup");
  const waiting = { ...loop, nextRunAt: "2026-12-23T21:00:01Z" };
  render({ loop: waiting, activity: "Checking startup" });
  assert.doesNotMatch(main.textContent!, /Checking startup/);
  assert.match(main.textContent!, /Next pass in 00:02/);
  flushSync(() => t.mock.timers.tick(1000));
  assert.match(main.textContent!, /Next pass in 00:01/);
  t.mock.timers.setTime(Date.parse(loop.endsAt));
  flushSync(() => t.mock.timers.tick(1000));
  assert.equal(main.querySelector("[role=status]")?.textContent, "Time limit reached");
  assert.equal(main.querySelector("[role=timer]"), null);
});

test("stop prevents duplicate clicks, offers retry and isolates errors between loops", async t => {
  const { main, render, button } = mount(t);
  const request = Promise.withResolvers<void>();
  const onStop = t.mock.fn(() => request.promise);
  render({ onStop });
  flushSync(() => button().click());
  assert.equal(button().disabled, true);
  assert.match(button().textContent!, /Stopping/);
  flushSync(() => button().click());
  assert.equal(onStop.mock.callCount(), 1);
  request.reject(new Error("offline"));
  await t.waitFor(() => assert.ok(main.querySelector("[role=alert]")));
  assert.equal(button().disabled, false);
  const retry = Promise.withResolvers<void>();
  render({ onStop: () => retry.promise });
  flushSync(() => button().click());
  assert.equal(main.querySelector("[role=alert]"), null);
  assert.equal(button().disabled, true);
  render({ loop: { ...loop, id: "b", threadId: "other" } });
  retry.reject(new Error("late failure"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button().disabled, false);
  assert.equal(main.querySelector("[role=alert]"), null);
});
