import { buildAugmentedTurnPrompt, detectOneShotMode } from "../../src/server/experts/router.ts";
import { threadEvidence } from "../../src/client/lib/threadEvidence.ts";
import { writeFileSync } from "node:fs";

// Local challenge sets. These do not sample users or start a model.
const previous = "Just build it. Don't ask me any questions.";
const changeOfMind = [
  "Give me options before moving forward.",
  "Show options for the layout.",
  "Ask me questions about the requirements first.",
  "Let me choose the database.",
  "Ask me before making any changes.",
  "Stop and wait for my decision on the next step.",
  "Can you give me three options to pick from?",
  "Please ask a few clarifying questions first.",
  "Check with me before you proceed.",
  "Pause for approval after the plan.",
  "I changed my mind. Ask which version I prefer.",
  "This time I want to decide. Show me the alternatives first.",
];
const ordinary = [
  "What does the setting called ‘one-shot’ mean?",
  "Explain the phrase ‘just build it’ in the guide.",
  "The empty state should read “No questions yet”.",
  "Do not decide for me. Ask first.",
];
const immediate = [
  "Go with your recommendation and finish the update.",
  "Don't ask me questions. Handle this end to end.",
  "Decide for me and implement it.",
  "Just build it.",
];
const directives = [];
for (const [kind, cases, expected] of [
  ["override", changeOfMind, false],
  ["neutral or negated", ordinary, false],
  ["direct", immediate, true],
]) {
  for (const text of cases) {
    const history = kind === "override" ? [previous, text] : [text];
    const mode = detectOneShotMode(text, history);
    const prompt = buildAugmentedTurnPrompt(text, null, [], "", false, undefined, {
      uatIntent: "skip",
      threadId: "t",
      projectId: "p",
      oneShotMode: mode,
    });
    const actual = prompt.includes("NO-QUESTIONS MODE ACTIVE");
    directives.push({
      kind,
      text,
      history: history.slice(0, -1),
      expected,
      actual,
      pass: actual === expected,
    });
  }
}
// The inspector shows an action only when there is a question or a failure.
// No tool calls are added here. Ground truth is whether the reply still needs attention.
const open = [
  "The settings migration still needs a staging run.",
  "Checks passed. Mobile checkout remains untested.",
  "Which of the two budgets should I use?",
  "The release is blocked by a missing icon.",
  "The last scenario failed twice.",
  "Waiting for your approval before going ahead.",
  "I haven't checked the keyboard shortcuts yet.",
  "I was unable to open the settings page.",
  "The sign-in button is broken on mobile.",
  "The only outstanding task is to rerun the export.",
];
const closed = [
  "All checks passed.",
  "I verified checkout in WebKit and Chromium.",
  "The missing icon was restored and the build passed.",
  "The migration is complete. No further action is required.",
  "The editor is no longer blocked by the missing setting.",
  "The build was blocked by a typo. I fixed it and verified the result.",
  "I couldn't run it at first. The rerun passed.",
  "No next steps are required.",
  "The label now reads ‘Pending review’. The copy change is live.",
  "We changed the tooltip to explain what happens next. Done.",
];
const evidence = [];
for (const [cases, expected] of [
  [open, true],
  [closed, false],
])
  for (const text of cases) {
    const result = threadEvidence([
      { id: "m", role: "assistant", content: text, status: "done", toolCalls: [] },
    ]);
    const actual = !!(result?.question || result?.failure);
    evidence.push({
      text,
      expected,
      actual,
      quoted: actual ? result.claim : null,
      pass: actual === expected,
    });
  }
const report = { directives, evidence };
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + "\n");
for (const [set, rows] of Object.entries(report)) {
  console.log(set, rows.filter((r) => r.pass).length, "of", rows.length);
  for (const r of rows.filter((r) => !r.pass)) console.log(r.kind ?? "follow-up", r.text, r.actual);
}
