import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { HarnessDb } from "../src/server/db";
import type { Message, Project, Thread } from "../src/shared/types";
import { LoopResults, loopResults, passResult } from "../src/client/components/LoopResults";

const createdAt = new Date().toISOString();
function reply(pass: number, content: string, status: Message["status"] = "done"): Message {
  return { id: String(pass), threadId: "t", role: "assistant", content, status,
    loopPass: { id: "loop", goal: "Improve stability", pass }, createdAt,
    thoughts: "", attachments: [], consultations: [], toolCalls: [], orchestration: null,
    usage: null, errorMessage: null };
}

test("results group only tagged replies, keeping previous work visible during the next pass", () => {
  const entries = [reply(1, "Fixed retries. 54 tests passed."), reply(2, "Blocked: missing checkout.")];
  const results = loopResults([...entries, reply(3, "", "streaming"),
    { ...reply(4, "ordinary chat"), loopPass: null },
    { ...reply(5, "other loop"), loopPass: {id: "other", goal: "Check", pass: 1} }]);
  assert.deepEqual([...results.byMessage.keys()], ["2", "5"]);
  const html = renderToStaticMarkup(<LoopResults entries={results.groups.get("loop")!} onOpen={() => {}} />);
  assert.match(html, /Loop results.*Blocked.*missing checkout.*1 earlier pass.*Fixed retries/);
  assert.doesNotMatch(html, /ordinary chat|other loop|Pass 3/);
  assert.equal(passResult(reply(1, "", "cancelled")).label, "Stopped");
  assert.equal(passResult({...reply(1, "", "error"), errorMessage: "Offline"}).summary, "Offline");
});

test("loop identity and pass output survive streaming updates and reopening SQLite", t => {
  const dir = mkdtempSync(join(tmpdir(), "loop-results-"));
  const file = join(dir, "test.sqlite");
  let db = new HarnessDb(file);
  t.after(() => { db.close(); rmSync(dir, {recursive:true,force:true}); });
  db.createProject({id:"p", name:"Test", path:dir, kind:"web", description:"", gitBranch:null, createdAt, updatedAt:createdAt} as Project);
  db.createThread({id:"t", projectId:"p", title:"Test", providerId:"test", providerSessionId:null, model:null, thoughtLevel:null, mode:"default", consultationDepth:"auto",createdAt,updatedAt:createdAt} as Thread);
  const initial = reply(1, "", "streaming");
  db.createMessage(initial);
  db.updateMessage(initial.id, {status:"done", content:"Fixed startup."});
  db.close();
  db = new HarnessDb(file);
  const row = db.listMessages("t")[0];
  assert.deepEqual(row.loopPass, initial.loopPass);
  assert.equal(passResult(row).summary, "Fixed startup.");
});
