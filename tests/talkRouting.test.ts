import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAugmentedTurnPrompt } from "../src/server/experts/router";

test("a release expert knowledge match cannot turn speech into deployment instructions", () => {
  const prompt = (text: string) => buildAugmentedTurnPrompt(text, null, [
    { slug: "release-deploy", name: "Release", citations: [], brief: "" }
  ] as Parameters<typeof buildAugmentedTurnPrompt>[2], "", false);
  assert.doesNotMatch(prompt("Can you hear me? Can you hear me?"), /PRE-DEPLOY RELEASE GATE ACTIVE/);
  for (const question of ["Do not deploy", "How do I deploy?", "@release-deploy review this", "Deploy to staging"]) {
    assert.doesNotMatch(prompt(question), /PRE-DEPLOY RELEASE GATE ACTIVE/);
  }
  assert.match(prompt("Deploy this to production"), /PRE-DEPLOY RELEASE GATE ACTIVE/);
});
