import { chromium } from "playwright";
import { fixture, providers } from "./fixture.mjs";
import { probes } from "./profiles.mjs";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";

// A separate exploratory sample written after the build was frozen.
// Two extra expressions per action, using the original study's target order.
const extra = [
  ["load a repository from disk", "use a codebase I already have"],
  ["open another conversation", "blank slate"],
  ["undo the most recent patch", "put things back the way they were"],
  ["what was the charge for our chat", "where are my credits going"],
  ["email this transcript to myself", "give me a markdown file"],
  ["develop in isolation", "keep my checkout clean while I experiment"],
  ["catch me up on the release", "read the previous shift's notes"],
  ["restore my hidden thread", "show conversations I put away"],
  ["switch to a cheaper model", "can I adjust how long you think"],
  ["find that stack trace in this conversation", "look up the line about deployment"],
  ["repeat this each morning", "run a check every Monday at noon"],
  ["open a bash prompt", "let me issue terminal commands"],
  ["show your hotkeys", "what are the keyboard combinations"],
  ["can we use a darker appearance", "I prefer a bright background"],
  ["switch my provider login", "where do I configure the API key"],
  ["edit the repository conventions", "store coding instructions for next time"],
  ["can I browse the available specialists", "pick another reviewer for this task"],
  ["ask my experts to debate this", "open a group brainstorming session"],
  ["where can I inspect my modifications", "open the panel on the right"],
  ["please condense our conversation", "make room for more messages"],
];
const [before, after, dest, additionalFile] = process.argv.slice(2);
const sample = additionalFile ? JSON.parse(readFileSync(additionalFile, "utf8")) : extra;
const existing = new Set(probes.flatMap(([, set]) => set.split("|")));
if (additionalFile) for (const query of extra.flat()) existing.add(query);
assert.equal(sample.length, probes.length);
assert.ok(sample.every(pair => pair.length === 2 && pair.every(q => typeof q === "string" && q.trim())));
assert.equal(new Set(sample.flat()).size, 2 * probes.length);
assert.equal(sample.flat().filter((q) => existing.has(q)).length, 0);
const comparisons = sample.flatMap((pair, i) => pair.map((query) => ({ query, target: probes[i][0] })));
const browser = await chromium.launch();
const builds = {};
try {
  for (const [version, client] of [
    ["before", before],
    ["after", after],
  ]) {
    const bundle = readdirSync(client + "/assets").find((f) => f.startsWith("index-") && f.endsWith(".js"));
    builds[version] = createHash("sha256")
      .update(readFileSync(client + "/assets/" + bundle))
      .digest("hex");
    const server = await fixture(client);
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
      page.setDefaultTimeout(4500);
      await page.routeWebSocket("**/ws", () => {});
      await page.route("**/*", (r) => {
        const url = new URL(r.request().url());
        if (url.origin !== server.origin) return r.abort();
        return url.pathname === "/api/providers" ? r.fulfill({ json: providers(false) }) : r.continue();
      });
      await page.addInitScript(() => {
        localStorage.setItem("bldy_active_thread_id", "t120");
        localStorage.setItem("bldy_thread_by_project_v1", '{"proj":"t120"}');
      });
      await page.goto(server.origin + "/?setup=0");
      await page.locator('[data-message-id="t120-119"]').first().waitFor();
      const box = page.getByRole("combobox", { name: /Search commands/ });
      await page.keyboard.press("Control+k");
      for (const item of comparisons) {
        const found = page.waitForResponse((res) => {
          const url = new URL(res.url());
          return url.pathname === "/api/search" && url.searchParams.get("q") === item.query;
        });
        await box.fill(item.query);
        await (await found).finished();
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
        const options = await page.locator("#command-results [role=option]").evaluateAll((opts) =>
          opts.map((o) => ({
            name: o.querySelector(":scope > div > div")?.textContent?.trim(),
            review: o.dataset.suggested === "true",
          })),
        );
        const rank = options.findIndex((o) => o.name === item.target) + 1;
        item[version] = { rank, first: options[0]?.name ?? null, review: !!options[rank - 1]?.review };
      }
      await page.close();
    } finally {
      server.close();
    }
  }
} finally {
  await browser.close();
}
writeFileSync(dest, JSON.stringify({ builds, comparisons }, null, 2) + "\n");
for (const key of ["before", "after"])
  console.log(key, comparisons.filter((r) => r[key].rank > 0).length, "of", comparisons.length);
