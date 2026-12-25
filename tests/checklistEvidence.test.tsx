import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LiveTodoChecklist, LiveTurnStatus } from "../src/client/components/LiveTodoChecklist.js";

test("the reply footer starts with the observed phase and no invented plan or percentage", () => {
  const html = renderToStaticMarkup(
    <LiveTurnStatus plan={null} livePhase="Reading checkout.tsx" />
  );
  assert.match(html, /role="status"/);
  assert.match(html, /data-live-elapsed/);
  assert.match(html, /Reading checkout.tsx/);
  assert.doesNotMatch(html, /Implement|Verify build|width:\s*\d+%/);
});

test("the collapsed summary discloses failures even for older saved done plans", () => {
  const now = new Date().toISOString();
  const html = renderToStaticMarkup(
    <LiveTodoChecklist
      isStreaming={false}
      plan={{
        threadId: "t",
        messageId: "m",
        source: "provider",
        focus: null,
        startedAt: now,
        updatedAt: now,
        steps: [
          { id: "a", title: "Verify", status: "done" },
          { id: "b", title: "Publish", status: "unverified" },
        ],
      }}
      commandsByStep={
        new Map([
          ["a", [{ title: "npm test", toolCallId: "1", kind: "execute", status: "completed", exitCode: 1 }]],
        ])
      }
      renderCommands={() => null}
    />
  );
  assert.match(html, /1 failed/);
  assert.match(html, /1 unverified/);
  assert.doesNotMatch(html, /Completed|var\(--success\)/);
});
