import { buildAugmentedTurnPrompt, runTeamOrchestration, routeSpecialistsLocally } from "../src/server/experts/router.js";
import { getStarterExpert } from "../src/server/experts/starterLibrary.js";

import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createExpertsRouter } from "../src/server/routes/experts.js";

test("expert preview uses local matching without prompting a provider or disclosing playbook contents", async (t) => {
  const expert = {
    slug: "security",
    name: "Security",
    role: "specialist",
    autoConsult: true,
    triggers: ["checkout"],
    playbook: "Private instructions",
    memory: "Private project memory",
  };
  const run = t.mock.fn();
  const deps = {
    db: { getProject: (id: string) => (id === "p" ? { id } : null), searchExpertChunks: () => [] },
    store: { listProjectExperts: () => [expert], getProjectExpert: () => expert },
    provider: { runTurn: run, runStructuredPrompt: run },
  };
  const server = express()
    .use(express.json())
    .use(createExpertsRouter(deps as unknown as Parameters<typeof createExpertsRouter>[0]))
    .listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const preview = (prompt: string, depth: string, project = "p") =>
    fetch(`http://127.0.0.1:${address.port}/projects/${project}/experts/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, depth }),
    });
  for (const depth of ["auto_fast", "deep_panel"]) {
    const response = await preview("Review checkout", depth);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [
      { slug: "security", name: "Security", reason: "Matched: checkout" },
    ]);
  }
  assert.deepEqual(await (await preview("Review checkout", "off")).json(), []);
  assert.deepEqual(await (await preview("@security assess this", "off")).json(), [
    { slug: "security", name: "Security", reason: "Tagged @security" },
  ]);
  assert.equal((await preview("Review checkout", "auto_fast", "missing")).status, 404);
  const xPreview = await (await preview("Write X posts", "auto_fast")).json();
  assert.equal(xPreview[0].slug, "x-growth");
  assert.deepEqual(Object.keys(xPreview[0]).sort(), ["name", "reason", "slug"]);
  assert.deepEqual(await (await preview("Write X posts", "off")).json(), []);
  assert.equal((await (await preview("@x help", "off")).json())[0].slug, "x-growth");
  assert.equal(run.mock.callCount(), 0);
});

test("X content gets turn-only strategy guidance even on a design team", async () => {
  const prompt = "need help scheduling and writing x posts on orbit x. check trending topics, great hooks and generate me 3 posts that can be scheduled today";
  const design = { ...getStarterExpert("ui-ux-design")!, memory: "", autoConsult: true };
  const roster = [design];
  const params = {
    prompt, project: { id: "demo", name: "Demo" },
    db: { searchExpertChunks: (_id: string, _query: string, options: {expertSlug?: string}) =>
      options.expertSlug ? [] : [1,2,3].map(() => ({ expertSlug: design.slug, rank: -3 })) },
    store: {
      listProjectExperts: () => roster,
      getProjectManager: () => ({ slug: "manager", name: "Manager", memory: "", playbook: "" }),
      getProjectExpert: (_project: unknown, slug: string) => roster.find(ex => ex.slug === slug),
    },
    provider: {
      runStructuredPrompt: async () => ({ assignments: [{expert_slug: design.slug}] }),
      runHeadlessPrompt: async () => ({text:"Reviewed"}),
    },
  } as unknown as Parameters<typeof runTeamOrchestration>[0];
  const route = (text: string) => routeSpecialistsLocally(params.db, params.store, params.project, text);
  for (const text of [prompt, "Draft a thread for Twitter", "Schedule posts on X", "@x help"]) {
    assert.equal(route(text)[0]?.expert.slug, "x-growth", text);
  }
  for (const text of ["Fix the X axis", "Adjust Orbit X sidebar spacing", "Schedule a meeting"]) {
    assert.ok(!route(text).some(m => m.expert.slug === "x-growth"));
  }
  assert.deepEqual(route(prompt).map(m => m.expert.slug), ["x-growth"]);
  for (const depth of ["auto_fast", "deep_panel"] as const) {
    const result = await runTeamOrchestration({...params, depth});
    assert.equal(result.consultations[0].slug, "x-growth");
    const dispatched = buildAugmentedTurnPrompt(
      prompt, result.orchestration, result.consultations, result.managerBrief, false
    );
    assert.match(dispatched, /@x-growth/);
    assert.match(dispatched, /30 optional hooks/);
    assert.ok(dispatched.endsWith(prompt));
    if (depth === "auto_fast") assert.doesNotMatch(dispatched, /@ui-ux-design/);
  }
  assert.equal(roster.length, 1);
  assert.deepEqual((await runTeamOrchestration({...params, depth:"off"})).consultations, []);
  roster.push({...getStarterExpert("x-growth")!, memory: "", autoConsult: false});
  assert.deepEqual(route(prompt), []);
  assert.equal(route("@x " + prompt)[0]?.expert.slug, "x-growth");
});
