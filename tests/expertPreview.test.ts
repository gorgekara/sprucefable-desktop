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
  assert.equal(run.mock.callCount(), 0);
});
