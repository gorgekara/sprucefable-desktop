import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessDb } from "../src/server/db.js";
import { advancePlanFromToolCalls, finalizeTurnPlan, reconcilePlanSteps } from "../src/server/turnPlanService.js";
import type { LiveTurnPlan, ToolCallRecord } from "../src/shared/types.js";

const now = new Date().toISOString();
const plan: LiveTurnPlan = {
  threadId: "t", messageId: "m", source: "provider", focus: null, startedAt: now, updatedAt: now,
  steps: [
    { id: "a", title: "Inspect", status: "in_progress" },
    { id: "b", title: "Verify", status: "pending" },
  ],
};
const first: ToolCallRecord = { toolCallId: "one", title: "ls", kind: "execute", status: "in_progress" };
const second: ToolCallRecord = { toolCallId: "two", title: "npm test", kind: "execute", status: "completed" };

test("late command failure stays with its original step after a provider update", () => {
  let current = advancePlanFromToolCalls(plan, [first], first);
  current.steps = reconcilePlanSteps(current.steps, [
    { id: "new-a", title: "Inspect", status: "done" },
    { id: "new-b", title: "Verify", status: "in_progress" },
  ]);
  current = advancePlanFromToolCalls(current, [first, second], second);
  const failed = { ...first, status: "failed" as const };
  current = advancePlanFromToolCalls(current, [failed, second], failed);
  assert.deepEqual(current.steps.map(s => s.toolCallIds), [["one"], ["two"]]);
});

test("derived command groups survive completion and SQLite reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "plan-test-"));
  const original = process.env.BLDY_DATA_DIR;
  process.env.BLDY_DATA_DIR = dir;
  let db = new HarnessDb();
  t.after(() => {
    db.close();
    if (original === undefined) delete process.env.BLDY_DATA_DIR;
    else process.env.BLDY_DATA_DIR = original;
    rmSync(dir, { recursive: true, force: true });
  });
  db.createProject({ id: "p", name: "Test", path: dir, folders: [], kind: "web", description: "",
    isGitRepo: false, gitBranch: null, storeExpertsInRepo: false, createdAt: now, updatedAt: now });
  db.createThread({ id: "t", projectId: "p", title: "Test", providerId: "codex", providerSessionId: null,
    model: null, thoughtLevel: null, mode: "default", consultationDepth: "off", expertsOnly: false,
    isRunning: false, hasUnread: false, createdAt: now, updatedAt: now });
  db.createMessage({ id: "m", threadId: "t", role: "assistant", content: "", thoughts: "",
    attachments: [], orchestration: null, consultations: [], toolCalls: [], usage: null, status: "streaming", createdAt: now });
  const started = advancePlanFromToolCalls({ ...plan, source: "derived" }, [first], first);
  const calls = [first, second];
  const turnPlan = finalizeTurnPlan(advancePlanFromToolCalls(started, calls, second), "done");
  db.updateMessage("m", { content: "Done", turnPlan, toolCalls: calls });
  db.updateMessage("m", { status: "done" });
  db.close();
  db = new HarnessDb();
  assert.deepEqual(db.getMessage("m")?.turnPlan?.steps.map(s => s.toolCallIds), [["one"], ["two"]]);
});

test("the review-only phase and AI proposals never claim implementation", async () => {
  const { buildInitialTurnPlan, generateAiTurnSteps, mergeAiStepsIntoPlan } = await import("../src/server/turnPlanService.js");
  const prompt = "Review the checkout UI and report risks. Do not change files.";
  const initial = buildInitialTurnPlan({ threadId: "t", messageId: "m", prompt });
  assert.deepEqual(initial.steps, []);
  assert.doesNotMatch(initial.focus!, /implement|build/i);
  assert.equal(await generateAiTurnSteps({ prompt } as never), null);
  const proposed = mergeAiStepsIntoPlan(initial, ["Inspect", "Summarize findings"], []);
  assert.ok(proposed.steps.every(step => step.status === "pending"));
  const observed = advancePlanFromToolCalls(proposed, [first], first);
  assert.deepEqual(observed.steps.map(step => step.toolCallIds), [["one"]]);
  assert.equal(mergeAiStepsIntoPlan(observed, ["Edit", "Build"], [first]), observed);
});

test("a successful response preserves failures and leaves pending or unsupported work unverified", () => {
  const finished = finalizeTurnPlan({ ...plan, steps: [
    { id: "f", title: "Build", status: "failed" },
    { id: "p", title: "Check", status: "pending" },
    { id: "s", title: "Deploy", status: "skipped" },
    { id: "r", title: "Poll", status: "in_progress" },
    { id: "d", title: "Unsupported", status: "done" },
  ] }, "done");
  assert.deepEqual(finished.steps.map(step => step.status), ["failed", "unverified", "skipped", "unverified", "unverified"]);
  assert.match(finished.focus!, /failed/);
});

test("failed and incomplete commands cannot produce a successful checklist", () => {
  const failed = { ...second, exitCode: 1 };
  const current = advancePlanFromToolCalls({ ...plan, source: "derived", steps: [] }, [first, failed], failed);
  assert.deepEqual(finalizeTurnPlan(current, "done").steps.map(step => step.status), ["unverified", "failed"]);
  const updated = reconcilePlanSteps(current.steps, [{ id: "new", title: "Design", status: "pending" }]);
  assert.equal(updated.find(step => step.status === "failed")?.toolCallIds?.[0], "two");
  assert.deepEqual(updated[0].toolCallIds, []);
});
