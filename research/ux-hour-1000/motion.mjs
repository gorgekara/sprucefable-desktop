import { chromium, webkit } from "playwright";
import { fixture, providers } from "./fixture.mjs";
import { setTimeout as sleep } from "node:timers/promises";
import { writeFileSync } from "node:fs";

// A counterfactual in disposable tabs. Leave the production client on disk untouched.
const [dest, client] = process.argv.slice(2);
const server = await fixture(client),
  data = [];
const start = new Date().toISOString();
const frames = (page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (let pair = 1; pair <= 8; pair++)
        for (const instant of pair % 2 ? [false, true] : [true, false]) {
          const page = await browser.newPage({
            viewport: { width: 1280, height: 720 },
            reducedMotion: "reduce",
            serviceWorkers: "block",
          });
          page.setDefaultTimeout(6000);
          await page.routeWebSocket("**/ws", () => {});
          await page.route("**/*", (route) => {
            const { origin, pathname } = new URL(route.request().url());
            if (origin !== server.origin) return route.abort();
            if (pathname === "/api/providers") return route.fulfill({ json: providers(false) });
            return route.continue();
          });
          await page.addInitScript((instant) => {
            localStorage.setItem("bldy_active_thread_id", "t1000");
            localStorage.setItem("bldy_thread_by_project_v1", '{"proj":"t1000"}');
            localStorage.setItem("bldy_right_sidebar_open", "false");
            const original = Element.prototype.scrollIntoView;
            window.requests = 0;
            Element.prototype.scrollIntoView = function (o) {
              if (this.dataset.messageId === "t1000-2" && o?.behavior === "smooth") {
                window.requests++;
                if (instant) return original.call(this, { ...o, behavior: "instant" });
              }
              return original.apply(this, arguments);
            };
          }, instant);
          await page.goto(server.origin + "/?setup=0");
          await page.locator('[data-message-id="t1000-999"]').first().waitFor();
          const input = page.getByLabel("Message composer", { exact: true }).first();
          await input.waitFor();
          const timed = async (action) => {
            const t = performance.now();
            await action();
            return Math.round(performance.now() - t);
          };
          const key = async () => {
            await input.focus();
            return timed(async () => {
              await page.keyboard.press("a");
              await frames(page);
            });
          };
          await sleep(120);
          const before = await key();
          const found = await timed(async () => {
            await page.keyboard.press("Control+f");
            await page.getByLabel("Search messages in thread").fill("ORCHID-417");
            await page.waitForFunction(() => {
              const e = document.querySelector('[data-message-id="t1000-2"]');
              if (!e) return false;
              const b = e.getBoundingClientRect();
              return e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
            });
          });
          const requests = await page.evaluate(() => window.requests);
          const close = await timed(async () => {
            await page.keyboard.press("Escape");
            await frames(page);
          });
          await sleep(200);
          const after = await key();
          const count = await page.locator("[data-message-id]").count();
          if ((await input.inputValue()) !== "aa") throw Error("Editor focus check failed");
          data.push({ engine: engine.name(), pair, instant, requests, found, close, before, after, count });
          await page.close();
          await sleep(250);
        }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
writeFileSync(dest, JSON.stringify({ start, end: new Date().toISOString(), data }, null, 2) + "\n");
for (const [key, items] of Object.entries(Object.groupBy(data, (r) => r.engine + " " + r.instant)))
  console.log(
    key,
    items.map((r) => [r.found, r.close, r.before, r.after]),
  );
