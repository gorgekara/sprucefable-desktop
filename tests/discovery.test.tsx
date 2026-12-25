import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectStart } from "../src/client/components/ProjectStart";
import { OnboardingSetupModal } from "../src/client/components/OnboardingSetupModal";
import { commandPhrase, aliasMatch, suggestCommand } from "../src/client/lib/commandSearch";
import { scheduleDestination } from "../src/shared/orbitX";

test("new thread displays the emblem, question and current project in order", () => {
  const project = { id: "a", name: "Ideas & <drafts>", kind: "web", path: "/ideas" } as const;
  const other = { ...project, id: "b", name: "Notes", path: "/notes" };
  const html = renderToStaticMarkup(
    <ProjectStart project={project} projects={[other, project]} onSelectProject={() => {}} />
  );
  assert.match(html, /project-start-mark.*<h2[^>]*>What do you want to build next\?<\/h2>.*<select[^>]*aria-label="Project for new thread"/);
  assert.match(html, /<option value="b">Notes<\/option>/);
  assert.match(html, /<option value="a" selected="">Ideas &amp; &lt;drafts&gt;<\/option>/);
  assert.doesNotMatch(html, /Recent threads|Project handoff|\/ideas|\/notes/);
});

test("project picker disambiguates matching names and can be locked while sending", () => {
  const project = { id: "a", name: "Client", kind: "desktop", path: "/one" } as const;
  const other = { ...project, id: "b", path: "/two" };
  const html = renderToStaticMarkup(
    <ProjectStart project={other} projects={[project, other]} onSelectProject={() => {}} disabled />
  );
  assert.match(html, /<select[^>]*disabled=""/);
  assert.match(html, /Client — \/one/);
  assert.match(html, /Client — \/two/);
});

test("first setup step exposes providers and permissions with optional customization", () => {
  const html = renderToStaticMarkup(<OnboardingSetupModal {...{
    open:true, providers:[], appSettings:{}, themeConfig:{}, draftPrefs:{}
  } as React.ComponentProps<typeof OnboardingSetupModal>} />);
  assert.match(html,/Checking providers/);
  assert.match(html,/Ask permissions/);
  assert.match(html,/Customize/);
  assert.match(html,/Continue offline/);
  assert.match(html,/Run edits and commands without asking/);
  assert.doesNotMatch(html,/data-onboarding-uat-card|Default thinking effort/);
});

test("phrasing, plural aliases and misspelling suggestions", () => {
  for (const [q,id] of [["Could you please edit my team?", "experts"], ["How can I resume my last session?", "handoff"], ["experts","experts"], ["Please restore my chat","archive"]]) {
    assert(aliasMatch("action-"+id,commandPhrase(q)));
  }
  assert(!aliasMatch("action-quick-rewind",commandPhrase("restore my chat")));
  for (const q of ["hanodff","handof","handofff","handiff"]) assert.equal(suggestCommand(q,["Project Handoff"]),"handoff");
  assert.equal(suggestCommand("unrelated",["Project Handoff"]),undefined);
});

test("Orbit questions are read-only and scoped to explicit intent", () => {
  for (const q of ["Is there anything queued on Orbit X today?", "What tweets are scheduled for Orbit X today?", "Could you check Orbit X?"]) {
    assert.equal(scheduleDestination(q,null),"timeline");
  }
  for (const q of ["Write what goes out on Orbit X today","Schedule a post on Orbit X today","What goes out on Orbit X tomorrow?", "Write a post about Orbit X"]) {
    assert.equal(scheduleDestination(q,"orbit"),undefined);
  }
  assert.equal(scheduleDestination("what do i have scheduled today",null),"spruce");
});

test("intent matching covers new wording, ambiguous context and multiword corrections", async () => {
  const { commandIntent, correctCommand } = await import("../src/client/lib/commandSearch");
  for (const [input, target] of [
    ["Could you show the credits used on this task?", "show-cost"],
    ["Trim the tokens in my current chat", "compact-thread"],
    ["Please download our discussion as a file", "export-thread"],
    ["Show the coding standards for this repository", "project-rules"],
    ["Set a weekly reminder for Wednesday", "new-schedule"],
    ["Jump back to a checkpoint", "quick-rewind"],
    ["Begin a fresh discussion", "new-thread"],
    ["Show me our last conversation from the archive", "archive"],
    ["Open the console for this workspace", "terminal"],
  ]) assert.equal(commandIntent(input), "action-" + target, input);
  assert.equal(commandIntent("Don't export the transcript"), undefined);
  assert.equal(commandIntent("Apollo migration"), undefined);
  assert.equal(correctCommand("toggle termnial", ["Toggle Terminal"]), "toggle terminal");
  assert.equal(correctCommand("edit memory", ["Edit Memory"]), undefined);
  assert.equal(correctCommand("memory/folder", ["Edit Memory"]), undefined);
});

test("composer hints advertise relevant local actions only", async () => {
  const { contextAction } = await import("../src/client/components/ContextActionHint");
  assert.equal(contextAction("How many credits did we spend?"), "show-cost");
  assert.equal(contextAction("What files were changed recently?"), "inspector");
  assert.equal(contextAction("Please show me our handoff"), "handoff");
  for (const text of ["", "/diff", "write a cost calculation service", "how much will this product cost?", "show changes\nthen deploy", "delete everything", "export transcript"]) {
    assert.equal(contextAction(text), null, text);
  }
});

test("indirect goals resolve to reviewable commands without hijacking unrelated requests", async () => {
  const { commandIntent } = await import("../src/client/lib/commandSearch");
  for (const [input, target] of [
    ["Go back", "quick-rewind"],
    ["put the code back the way it was", "quick-rewind"],
    ["pick up work", "handoff"],
    ["show the previous shift's notes", "handoff"],
    ["open an existing codebase", "new-project"],
    ["start with a clean slate", "new-thread"],
    ["keep my checkout clean while I experiment", "new-worktree-thread"],
    ["show chats I put away", "archive"],
    ["change how long you think", "switch-model"],
    ["use a brighter background", "theme"],
    ["group brainstorming", "forum"],
    ["show the panel on the right", "inspector"],
    ["make room for more messages", "compact-thread"],
    ["free up room for chat", "compact-thread"],
  ]) assert.equal(commandIntent(input), "action-" + target, input);
  for (const input of ["go back to settings", "go back to the previous chat", "pick up a parcel",
    "don't go back", "how long will the tests take?", "make room on disk", "go back to main"]) {
    assert.notEqual(commandIntent(input), "action-quick-rewind", input);
  }
  assert.equal(commandIntent("go back to settings"), "action-settings");
  assert.equal(commandIntent("go back to the previous chat"), "action-archive");
  assert.equal(commandIntent("do not make room for more messages"), undefined);
});

test("correct a single displaced letter or plural typo within available command vocabulary", async () => {
  const { correctCommand } = await import("../src/client/lib/commandSearch");
  const vocabulary = ["Toggle Local Terminal", "Export Thread", "Manage Expert Squad", "experts", "search find text message", "Settings"];
  for (const [input, expected] of [
    ["termainl", "terminal"], ["terinmal", "terminal"], ["exprts", "experts"],
    ["serach messages", "search messages"], ["serach message", "search message"],
    ["experts", undefined], ["messages", undefined], ["serach mesages", undefined],
    ["terzxxl", undefined], ["experts/issues", undefined],
  ] as const) assert.equal(correctCommand(input, vocabulary), expected, input);
  assert.equal(correctCommand("termainl", ["Search messages"]), undefined);
});

test("specific goals beat incidental words, including a corrected search verb", async () => {
  const { commandIntent, correctCommand } = await import("../src/client/lib/commandSearch");
  const vocabulary = ["Search", "Find in Current Thread", "Open Team Forum", "Show Cost", "Write"];
  for (const [query, expected] of [
    ["Turn our discussion into a plain text file", "export-thread"],
    ["Get me up to speed with last week's changes", "handoff"],
    ["I hid my chat by mistake", "archive"],
    ["Please spend more time reasoning about it", "switch-model"],
    ["Serach this discussion", "find-in-thread"],
    ["Search within our discussion", "find-in-thread"],
    ["Run on weekdays at 9am", "new-schedule"],
    ["Show the key combination for save", "shortcuts"],
    ["Set the background to black", "theme"],
    ["Fit more messages in the chat window", "compact-thread"],
    ["How many tokens did we spend thinking?", "show-cost"],
    ["Search archived discussions", "archive"],
    ["Discuss this with the team", "forum"],
    ["Show all conversations I put away", "archive"],
  ]) {
    assert.equal(commandIntent(query, correctCommand(query, vocabulary)), "action-" + expected, query);
  }
});

test("intent matching ignores negations and unrelated objects", async () => {
  const { commandIntent } = await import("../src/client/lib/commandSearch");
  for (const query of [
    "don't spend more time thinking", "never turn this discussion into text",
    "do not serach this discussion", "make the photo background white",
    "fit a longer label into this window", "I accidentally hid the banner",
    "bring this video up to speed", "cancel the check on weekdays at 8",
  ]) assert.equal(commandIntent(query), undefined, query);
});
