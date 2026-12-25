import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExpertInvocationStage, type UnifiedExpertDispatch } from "../src/client/components/ExpertInvocationStage";

test("consultation dots appear only while an expert is running", () => {
  function card(status: UnifiedExpertDispatch["status"], streaming: boolean) {
    const expert: UnifiedExpertDispatch = {
      id: "1", slug: "design", name: "Design", field: "UI", color: "#abcdef",
      role: "specialist", source: "consultation", status, modeLabel: "Review",
      missionSummary: "Review layout", isMatchedExpert: true,
    };
    return renderToStaticMarkup(<ExpertInvocationStage orchestration={null}
      dispatches={[expert]} experts={[]} isMessageStreaming={streaming}
      onOpenForumTopic={() => {}} onDiscussInForum={() => {}} />);
  }
  assert.equal(card("running", true).match(/expert-dot-/g)?.length, 3);
  for (const html of [card("done", false), card("done", true), card("failed", true), card("running", false)]) {
    assert.doesNotMatch(html, /expert-dot-|sm:inline-flex items-center gap-0.5 px-0.5/);
  }
  assert.match(card("done", false), /Consulted Design/);
});

test("expert cards name included specialists without showing their briefs or timings", () => {
  const dispatches = ["Design", "Engineering"].map((name): UnifiedExpertDispatch => ({
    id: name, slug: name.toLowerCase(), name, field: "UI", color: "#abcdef",
    role: "specialist", source: "consultation", status: "done", modeLabel: "Review",
    missionSummary: "Advise on visual craft", durationLabel: "9ms", isMatchedExpert: true,
  }));
  for (const streaming of [true, false]) {
    const html = renderToStaticMarkup(<ExpertInvocationStage orchestration={null}
      dispatches={dispatches} experts={[]} isMessageStreaming={streaming}
      onOpenForumTopic={() => {}} onDiscussInForum={() => {}} />);
    assert.match(html, /2 experts included/);
    assert.match(html, /Design/);
    assert.match(html, /Engineering/);
    assert.doesNotMatch(html, /Advise on visual craft|9ms|@design/);
  }
});
