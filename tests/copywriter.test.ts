import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HarnessDb } from "../src/server/db.js";
import { ExpertStore } from "../src/server/experts/store.js";
import { routeSpecialistsLocally } from "../src/server/experts/router.js";

test("copywriter joins writing requests and keeps its editing guidance in the brief", t => {
  const dir = mkdtempSync(join(tmpdir(), "copywriter-"));
  const db = new HarnessDb(join(dir, "test.db"));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const now = new Date().toISOString();
  const project = db.createProject({
    id: "copy-test", name: "Test", path: dir, folders: [], kind: "web",
    description: "", isGitRepo: false, gitBranch: null, storeExpertsInRepo: true,
    createdAt: now, updatedAt: now,
  });
  const store = new ExpertStore(db);
  store.installStarterExperts(project, ["ui-ux-design", "web-frontend", "copywriter"]);
  const route = (prompt: string) => routeSpecialistsLocally(db, store, project, prompt)
    .find(match => match.expert.slug === "copywriter");
  for (const prompt of ["i need to write copy for the landing page", "Humanise this draft",
    "Humanize my email", "Make this sound less like AI", "@copywriter shorten this"]) {
    const match = route(prompt);
    assert.ok(match, prompt);
    assert.match(match.matchedBodies[0].slice(0, 1400), /Never invent/);
  }
  assert.equal(route("Copy a file into the assets folder"), undefined);
});
