import { chromium, webkit } from "playwright";
import { fixture, providers } from "./fixture.mjs";
import { writeFileSync } from "node:fs";
const [dest, client] = process.argv.slice(2);
const server = await fixture(client),
  output = [];
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const [key, explicitTabIndex] of [
        ["Tab", false],
        ["Alt+Tab", false],
        ["Tab", true],
      ]) {
        const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
        page.setDefaultTimeout(4000);
        await page.routeWebSocket("**/ws", () => {});
        await page.route("**/*", (route) => {
          const { origin, pathname } = new URL(route.request().url());
          if (origin !== server.origin) return route.abort();
          return pathname === "/api/providers"
            ? route.fulfill({ json: providers(false) })
            : route.continue();
        });
        await page.addInitScript(() => {
          localStorage.setItem("bldy_active_thread_id", "t120");
          localStorage.setItem("bldy_thread_by_project_v1", '{"proj":"t120"}');
        });
        await page.goto(server.origin + "/?setup=0");
        await page.locator('[data-message-id="t120-119"]').first().waitFor();
        const skip = page.getByRole("button", { name: "Skip to composer" });
        await skip.waitFor({ state: "attached" });
        if (explicitTabIndex) await skip.evaluate((e) => (e.tabIndex = 0));
        await page.keyboard.press(key);
        const first = await page.evaluate(
          () =>
            document.activeElement?.getAttribute("aria-label") ||
            document.activeElement?.textContent?.trim().slice(0, 50),
        );
        const reached = await skip.evaluate((e) => document.activeElement === e);
        if (reached) {
          await page.keyboard.press("Enter");
          await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
        }
        output.push({ engine: engine.name(), key, explicitTabIndex, first, reached });
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
writeFileSync(dest, JSON.stringify(output, null, 2) + "\n");
console.log(output);
