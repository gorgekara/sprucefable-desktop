import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { childMode } from "../src/server/childPermissions.js";
import { detectUatVideoIntent } from "../src/server/experts/router.js";
import { QaUatJobService, qaCheckOutcome } from "../src/server/qaUatJobService.js";
import type { AgentProvider, ProviderTurnInput } from "../src/server/providers/types.js";
import type { Message, PendingPermission, Project, Thread, ToolCallRecord } from "../src/shared/types.js";

const check: ToolCallRecord = {
  toolCallId: "test",
  kind: "execute",
  title: "npx playwright test",
  status: "completed",
  exitCode: 0,
};
const message = {
  id: "m",
  threadId: "t",
  role: "assistant",
  status: "done",
  content: "All done.",
  attachments: [],
  toolCalls: [],
} as unknown as Message;

test("recording refusals, quoted instructions and questions win even over a stale manual intent", () => {
  const qa = new QaUatJobService({ db: { getSetting: () => "true" } } as never);
  for (const prompt of [
    "Do not record a UAT video",
    "Skip the UAT video and check the form",
    "What is a UAT video?",
    "How do I record a UAT video?",
    "Don't record a demo video.",
    "Build the form without recording.",
    "Please record a UAT video. Actually, no video.",
    'The docs say "record a UAT video".',
    "Explain what happens, then record a UAT video as an example.",
    "If I say, record a video, what happens?",
    "Explain how to create a walkthrough video.",
    "UAT video",
    "Test checkout, no recording needed",
  ]) {
    assert.equal(detectUatVideoIntent(prompt, false, "default"), "skip", prompt);
    assert.equal(
      qa.shouldAutoStartForTurn({
        prompt,
        mode: "default",
        message,
        uatIntent: "manual",
        expertsOnly: false,
      }),
      false
    );
  }
  for (const prompt of [
    "Record a UAT video",
    "Record a video of how checkout works",
    "Fix checkout and then record a narrated demo video",
    "Can you please record a walkthrough video?",
    "Please create a screen recording",
  ]) {
    assert.equal(detectUatVideoIntent(prompt, false, "default"), "manual", prompt);
  }
});

test("automatic QA requires opt-in plus completed UI edits, or an explicit request", () => {
  const prompt = "Implement the shopping cart";
  const edited = { ...message, toolCalls: [{ ...check, kind: "edit", locations: ["Form.tsx", "Form.css"] }] };
  const params = {
    prompt,
    uatIntent: "auto_major" as const,
    message: edited,
    mode: "default",
    expertsOnly: false,
  };
  for (const value of [null, "false", "true"]) {
    const qa = new QaUatJobService({ db: { getSetting: () => value } } as never);
    assert.equal(qa.shouldAutoStartForTurn(params), value === "true");
    assert.equal(qa.shouldAutoStartForTurn({ ...params, message }), false);
    assert.equal(
      qa.shouldAutoStartForTurn({ ...params, prompt: "Record a UAT video", uatIntent: "manual" }),
      true
    );
    assert.equal(qa.shouldAutoStartForTurn({ ...params, mode: "plan" }), false);
    assert.equal(qa.shouldAutoStartForTurn({ ...params, expertsOnly: true }), false);
  }
});

test("a video, a plain string, and a command mentioning tests cannot demonstrate a pass", () => {
  for (const title of [
    "echo playwright test",
    "npx playwright screenshot",
    "npm test || true",
    "npm test --help",
    "curl -X POST http://localhost/api/uat/compose",
  ]) {
    assert.equal(qaCheckOutcome([{ ...check, title }]).checkStatus, "unverified");
  }
  assert.equal(qaCheckOutcome([{ ...check, exitCode: 1 }]).checkStatus, "failed");
  assert.equal(qaCheckOutcome([{ ...check, status: "in_progress" }]).checkStatus, "running");
});

async function runWorker(opts: {
  providerId?: string;
  mode?: string;
  calls?: ToolCallRecord[];
  video?: boolean;
  missing?: boolean;
}) {
  const dir = mkdtempSync(join(tmpdir(), "qa-worker-"));
  const inputs: ProviderTurnInput[] = [];
  const permissions: PendingPermission[] = [];
  const provider: Pick<AgentProvider, "runTurn" | "id"> = {
    id: opts.providerId ?? "codex",
    async runTurn(input, callbacks) {
      inputs.push(input);
      const decision = await callbacks.onPermissionRequest!({
        threadId: input.threadId,
        requestId: "q",
        title: "Run test",
        kind: "execute",
        toolCallId: "test",
        createdAt: new Date().toISOString(),
        options: [
          { optionId: "yes", kind: "allow_once", name: "Once" },
          { optionId: "always", kind: "allow_always", name: "Always" },
        ],
      });
      assert.equal(decision, null);
      const toolCalls = opts.calls ?? [check];
      for (const call of toolCalls) callbacks.onToolCall?.(call);
      return {
        sessionId: null,
        thoughts: "",
        usage: null,
        text: "Passed.",
        toolCalls,
        stopReason: "end_turn",
      };
    },
  };
  const worker = new QaUatJobService({
    serverOrigin: "http://127.0.0.1:47319",
    db: { getMessage: () => (opts.video ? { attachments: [{ kind: "video", id: "clip" }] } : message) },
    expertStore: { listProjectExperts: () => [] },
    providers: { has: (id: string) => id === provider.id, get: () => provider },
    wsHub: {
      broadcast() {},
      async requestPermission(request: PendingPermission) {
        permissions.push(request);
        return null;
      },
    },
  } as never);
  try {
    const project = { id: "p", path: dir, folders: [dir], name: "QA" } as Project;
    const thread = {
      id: "t",
      projectId: project.id,
      providerId: provider.id,
      mode: opts.mode ?? "default",
      title: "QA",
      expertsOnly: false,
      worktreePath: opts.missing ? join(dir, "gone") : null,
    } as Thread;
    const { id } = worker.startBackgroundQaUat({ project, message, thread, manual: true });
    await setImmediate();
    return { job: worker.getJob(id)!, inputs, permissions };
  } finally {
    worker.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("both providers keep child permissions at or below the parent and surface additional grants", async () => {
  for (const providerId of ["codex", "antigravity"]) {
    for (const mode of ["default", "accept-edits", "bypass", "auto", "plan", "read-only", "unexpected"]) {
      const { inputs, job, permissions } = await runWorker({ providerId, mode });
      const allowed = childMode({ mode, expertsOnly: false }, "bypass");
      if (["plan", "read-only", "unexpected"].includes(mode)) {
        assert.equal(allowed, "plan");
        assert.equal(inputs.length, 0);
        assert.equal(job.status, "error");
        continue;
      }
      assert.equal(allowed, mode === "auto" ? "bypass" : mode);
      assert.equal(inputs[0].mode, mode === "bypass" ? "auto" : mode);
      assert.match(inputs[0].prompt, /http:\/\/127\.0\.0\.1:47319\/api\/uat\/compose/);
      assert.equal(permissions[0].threadId, "t");
      assert.deepEqual(
        permissions[0].options.map((o) => o.optionId),
        ["yes"]
      );
      assert.equal(job.status, "done", job.errorMessage ?? "");
    }
  }
  assert.equal(childMode({ mode: "bypass", expertsOnly: true }), "plan");
  assert.equal(childMode({ mode: "bypass", expertsOnly: false }, "default"), "default");
});

test("a missing QA checkout never redirects work into the main directory", async () => {
  const { inputs, job } = await runWorker({ missing: true });
  assert.equal(inputs.length, 0);
  assert.equal(job.status, "error");
});

test("a completed test without video, failed test with video, and video alone stay distinct", async () => {
  const passed = (await runWorker({})).job;
  assert.equal(passed.checkStatus, "passed");
  assert.deepEqual(passed.checkToolCallIds, ["test"]);
  assert.equal(passed.recordingStatus, "missing");
  assert.equal(passed.status, "done");
  const failed = (await runWorker({ calls: [{ ...check, exitCode: 1 }], video: true })).job;
  assert.equal(failed.checkStatus, "failed");
  assert.equal(failed.recordingStatus, "attached");
  assert.equal(failed.status, "error");
  const noTests = (await runWorker({ calls: [], video: true })).job;
  assert.equal(noTests.checkStatus, "unverified");
  assert.equal(noTests.status, "error");
  const incomplete = (await runWorker({ calls: [{ ...check, status: "in_progress" }] })).job;
  assert.equal(incomplete.steps?.[0].status, "unverified");
  assert.equal(incomplete.checkStatus, "unverified");
});
