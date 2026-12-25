import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAugmentedTurnPrompt } from "../src/server/experts/router.js";

function promptFor(slug: string, deep = false) {
  return buildAugmentedTurnPrompt("Design a settings panel", {
    managerSlug: "project-manager", managerName: "Manager", managerColor: "",
    objective: "Settings", coordinationNotes: "", assignments: [], durationMs: 0,
    mode: deep ? "deep_panel" : "fast_orchestrated",
  }, [{
    expertId: slug, slug, name: slug, field: "", color: "", role: "specialist",
    reason: "Tagged", mode: deep ? "deep_panel" : "fast_grounded",
    brief: "Use the existing spacing scale.", citations: [], memoryUsed: false, durationMs: 0,
  }], "", false);
}

test("design consultations include reference guidance even with unrelated excerpts", () => {
  for (const deep of [false, true]) {
    const prompt = promptFor("ui-ux-design", deep);
    assert.match(prompt, /consult at least one/);
    assert.ok(prompt.includes("https://screeneryui.com"));
    assert.ok(prompt.includes("https://www.tasteskill.dev"));
    assert.match(prompt, /If neither library is accessible/);
    assert.match(prompt, /Use the existing spacing scale/);
  }
});

test("other experts do not receive the design lookup instruction", () => {
  assert.doesNotMatch(promptFor("backend-data"), /screeneryui|tasteskill/);
});
