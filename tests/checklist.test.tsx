import { ExpertInvocationStage } from "../src/client/components/ExpertInvocationStage.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { LiveTodoChecklist } from "../src/client/components/LiveTodoChecklist.js";

test("step controls disclose only their own commands and show failures while closed", t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    for (const key of ["window", "document"]) Reflect.deleteProperty(globalThis, key);
  });
  const now = new Date().toISOString();
  flushSync(() => root.render(
    <LiveTodoChecklist isStreaming onStepAction={() => {}} plan={{
      threadId: "t", messageId: "m", source: "provider", focus: null, startedAt: now, updatedAt: now,
      steps: [{ id: "a", title: "Inspect", status: "done" }, { id: "b", title: "Verify", status: "in_progress" }],
    }} commandsByStep={new Map([
      ["a", [{ toolCallId: "1", title: "ls", status: "completed", kind: "execute" }]],
      ["b", [{ toolCallId: "2", title: "npm test", status: "failed", kind: "execute" }]],
    ])} renderCommands={calls => <code>{calls[0].title}</code>} />
  ));
  assert.doesNotMatch(main.textContent!, /Add step/);
  assert.match(main.textContent!, /1 failed/);
  assert.equal(main.querySelector("code"), null);
  const buttons = main.querySelectorAll("button[aria-label*='commands for']");
  for (const [index, expected] of [[0, "ls"], [1, "npm test"], [1, undefined]] as const) {
    flushSync(() => (buttons[index] as HTMLElement).click());
    assert.equal(main.querySelector("code")?.textContent, expected);
  }
});

test("one expert card keeps the checklist and expert controls independent", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    for (const key of ["window", "document"]) Reflect.deleteProperty(globalThis, key);
  });
  const now = new Date().toISOString();
  function render(live: boolean) {
    flushSync(() => root.render(
      <ExpertInvocationStage orchestration={null} experts={[]} isMessageStreaming={live}
        onOpenForumTopic={() => {}} onDiscussInForum={() => {}}
        dispatches={[{ id: "design", name: "Design", slug: "design", field: "UI",
          color: "#abcdef", role: "specialist", source: "consultation", status: "done",
          modeLabel: "Review", missionSummary: "Review layout", isMatchedExpert: true,
          consultation: { expertId: "design", slug: "design", name: "Design", field: "UI",
            color: "#abcdef", role: "specialist", assignedTask: "Review layout", reason: "UI",
            mode: "fast_grounded", brief: "Checked spacing", citations: [], memoryUsed: false, durationMs: 50 } }]}>
        <LiveTodoChecklist embedded isStreaming={live} commandsByStep={new Map()}
          renderCommands={() => null} plan={{
            threadId: "t", messageId: "m", source: "provider", focus: null, startedAt: now, updatedAt: now,
            steps: [{ id: "a", title: "Verify layout", status: live ? "in_progress" : "done" }],
          }} />
      </ExpertInvocationStage>
    ));
  }
  const click = (selector: string) => flushSync(() => main.querySelector<HTMLButtonElement>(selector)!.click());
  render(true);
  assert.equal(main.childElementCount, 1);
  assert.equal(main.querySelector("[data-live-todo-checklist]")?.parentElement, main.firstElementChild);
  assert.equal(main.querySelector("[data-live-todo-checklist] > .rounded-xl"), null);
  click('[aria-label="Collapse expert squad cards"]');
  assert.match(main.textContent!, /Verify layout/);
  click('[title="Collapse checklist"]');
  click('[aria-label="Expand expert squad cards"]');
  assert.doesNotMatch(main.textContent!, /Review layout/);
  click('button.expert-stage-card[aria-expanded="false"]');
  assert.match(main.textContent!, /Review layout/);
  assert.ok(main.querySelector('button.expert-stage-card[aria-expanded="true"]'));
  click('[data-live-todo-checklist="streaming-collapsed"] button');
  assert.ok(main.querySelector('[data-live-todo-checklist="streaming"]'));
  render(false);
  await t.waitFor(() => assert.match(main.textContent!, /Completed 1\/1 steps/));
  click('[data-live-todo-checklist="completed"] button');
  assert.ok(main.querySelector('[data-live-todo-checklist="expanded"]'));
});

test("the waiting chat shows the owner even if an older checklist has focus", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LiveTurnStatus } = await import("../src/client/components/LiveTodoChecklist.js");
  const html = renderToStaticMarkup(<LiveTurnStatus
    plan={{ threadId: "t", messageId: "m", source: "provider", focus: "Preparing", steps: [], startedAt: "", updatedAt: "" }}
    livePhase="Waiting for “Design settings” to finish editing"
  />);
  assert.match(html, /role="status"[^>]*>Waiting for “Design settings” to finish editing/);
  assert.doesNotMatch(html, /Preparing/);
});
