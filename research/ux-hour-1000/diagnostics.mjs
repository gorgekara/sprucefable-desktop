import { chromium, webkit } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fixture, providers } from "./fixture.mjs";
import { probes } from "./profiles.mjs";

const [dir, client] = process.argv.slice(2);
mkdirSync(dir);
const server = await fixture(client);
const durability = [],
  corrections = [];
const oldText = "Check the refund flow on mobile and send me the test results.";
const newText = "Also check whether the invoice shows the discount.";
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 1100, height: 700 },
        reducedMotion: "reduce",
      });
      page.setDefaultTimeout(5000);
      let release, gate;
      await page.routeWebSocket("**/ws", () => {});
      await page.route("**/*", async (route) => {
        const { origin, pathname } = new URL(route.request().url());
        if (origin !== server.origin) return route.abort();
        if (pathname === "/api/providers") return route.fulfill({ json: providers(false) });
        if (pathname === "/api/threads/t12/messages" && route.request().method() === "POST") {
          await gate;
          return route.fulfill({ status: 422, json: { error: "Request rejected" } });
        }
        return route.continue();
      });
      await page.addInitScript(() => {
        localStorage.setItem("bldy_active_thread_id", "t12");
        localStorage.setItem("bldy_thread_by_project_v1", '{"proj":"t12"}');
        localStorage.setItem("bldy_right_sidebar_open", "false");
        localStorage.setItem("bldy_theme_v2", "light");
      });
      const input = page.getByLabel("Message composer", { exact: true }).first();
      const swap = page.getByRole("button", { name: "Swap drafts" });
      await page.goto(server.origin + "/?setup=0");
      await input.waitFor();
      for (const swaps of [0, 1]) {
        gate = new Promise((resolve) => (release = resolve));
        await input.fill(oldText);
        await input.press("Enter");
        await page.getByText("Sending…", { exact: true }).first().waitFor();
        await input.fill(newText);
        release();
        await swap.waitFor();
        if (swaps) await swap.click();
        await sleep(650);
        const before = await input.inputValue();
        const stored = await page.evaluate(
          ([a, b]) => {
            const data = localStorage.getItem("bldy_drafts_v1");
            return { savedFirst: data.includes(a), savedSecond: data.includes(b) };
          },
          [oldText, newText],
        );
        if (engine === chromium && !swaps) await page.screenshot({ path: dir + "/before.png" });
        await page.reload();
        await input.waitFor();
        await sleep(450);
        const after = await input.inputValue();
        if (engine === chromium && !swaps) await page.screenshot({ path: dir + "/after.png" });
        durability.push({
          engine: engine.name(),
          swaps,
          before,
          after,
          stillSwappable: await swap.isVisible(),
          ...stored,
        });
        // Reset the restored outbox before the independent one-swap case.
        if (await swap.isVisible()) {
          await page.getByRole("button", { name: "Discard unsent draft" }).click();
          await swap.waitFor({state: "hidden"});
        }
      }
      if (engine === chromium) {
        await input.fill("");
        await page.keyboard.press("Control+k");
        const box = page.getByRole("combobox", {
          name: "Search commands, threads, messages, and projects",
        });
        const lookup = async (q) => {
          const result = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === "/api/search" &&
              new URL(res.url()).searchParams.get("q") === q,
          );
          await box.fill(q);
          await (await result).finished();
          await sleep(80);
          const options = await page
            .locator("#command-results [role=option]")
            .evaluateAll((opts) =>
              opts.map((o) => o.querySelector(":scope > div > div")?.textContent.trim()),
            );
          const message = await page.getByRole("dialog", { name: "Command palette" }).innerText();
          return { options, hint: message.match(/Did you mean “(.+?)”/)?.[1] };
        };
        for (const [target, words] of probes) {
          for (const query of words.split("|").slice(-2)) {
            const { options, hint } = await lookup(query);
            if (query === "expotr") await page.screenshot({ path: dir + "/hint.png" });
            const corrected = hint ? await lookup(hint) : null;
            corrections.push({
              target,
              query,
              rank: options.indexOf(target) + 1,
              hint: hint ?? null,
              correctedRank: corrected ? corrected.options.indexOf(target) + 1 : null,
            });
          }
        }
        await lookup("what did I spend here");
        await page.screenshot({ path: dir + "/cost.png" });
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
writeFileSync(dir + "/diagnostics.json", JSON.stringify({ durability, corrections }, null, 2) + "\n");
console.log(durability);
console.log(
  "Typos, direct, hints, intended result after retyping",
  corrections.length,
  corrections.filter((x) => x.rank).length,
  corrections.filter((x) => x.hint).length,
  corrections.filter((x) => x.correctedRank).length,
);
