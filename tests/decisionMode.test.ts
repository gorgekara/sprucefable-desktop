import { test } from "node:test";
import assert from "node:assert/strict";
import { changeDecision, decisionInstruction, decisionMode } from "../src/shared/decisionMode";
import { buildAugmentedTurnPrompt, detectOneShotMode } from "../src/server/experts/router";

test("the newest explicit choice wins, including future turns after a reversal", () => {
  const earlier = "Use your recommendations.";
  for (const pause of [
    "Wait for my approval",
    "Please ask before editing",
    "Let me decide",
    "I want to choose the approach",
    "Could you show three alternatives?",
    "Confirm before changing files",
  ]) {
    assert.equal(decisionMode(pause, [earlier]), "ask", pause);
    assert.equal(detectOneShotMode("Continue", [earlier, pause, "Continue"]), false);
    assert.equal(decisionMode(earlier, [pause]), "defaults");
  }
  assert.equal(decisionMode("Just do it. Actually, ask first."), "ask");
  assert.equal(decisionMode("Don't decide for me"), "ask");
  assert.equal(decisionMode("Don't just implement it"), "ask");
  assert.equal(decisionMode("I don't want you to decide for me."), "ask");
  assert.equal(decisionMode("Please one-shot this"), "defaults");
  assert.equal(decisionMode("Don't ask me any more questions"), "defaults");
  assert.equal(decisionMode("check the log", ["Just do it", ...Array(5).fill("neutral")]), null);
});

test("quoted copy, code, negations and informational mentions never grant autonomy", () => {
  for (const text of [
    "What does one-shot mean?",
    "Write “No more questions” on the button",
    "Explain 'decide for me'",
    "> just build it",
    "Don’t just do it",
    "Do not use defaults",
    "Paste " + String.fromCharCode(96) + "just do it" + String.fromCharCode(96),
  ]) {
    assert.notEqual(decisionInstruction(text), "defaults", text);
  }
  const text = changeDecision("Review checkout", "ask");
  assert.equal(decisionMode(text), "ask");
  const changed = changeDecision(text, "defaults");
  assert.equal(changed, "Review checkout\n\nUse the recommended defaults.");
  assert.equal(decisionMode(changed), "defaults");
  const prompt = buildAugmentedTurnPrompt(text, null, [], "", false, undefined, {
    projectId: "p",
    threadId: "t",
    uatIntent: "skip",
    askBeforeProceeding: true,
    oneShotMode: true,
  });
  assert.match(prompt, /ASK BEFORE PROCEEDING/);
  assert.doesNotMatch(prompt, /NO-QUESTIONS MODE ACTIVE/);
});
