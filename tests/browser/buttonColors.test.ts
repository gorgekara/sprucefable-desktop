import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import ts from "typescript";

test("action controls stay dark and readable across themes", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const css = readFileSync("dist/client/index.html", "utf8").match(/href="(\/assets\/index-[^"]+\.css)"/)?.[1];
  assert.ok(css);
  await page.setContent(`
    <button class="bg-[var(--action-bg)] text-[var(--action-fg)]">Save</button>
    <div class="spruce spruce-tools"><button class="spruce-send">Send</button></div>
    <button class="hover:bg-[var(--action-bg)] hover:text-[var(--action-fg)]">Hover</button>
    <button class="bg-[var(--accent)] text-[var(--on-accent)]">Primary</button>
  `);
  await page.addStyleTag({ path: "dist/client" + css });
  const script = ts.transpileModule(readFileSync("src/client/lib/themes.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  await page.addScriptTag({ content: `window.themes = {}; ((exports) => { ${script.outputText} })(window.themes);` });
  await page.getByText("Hover").hover();
  const failures = await page.evaluate(() => {
    const themes = (window as any).themes as typeof import("../../src/client/lib/themes");
    const failures: string[] = [];
    const ctx = document.createElement("canvas").getContext("2d")!;
    const { hex } = { hex(color: string) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const bytes = ctx.getImageData(0, 0, 1, 1).data;
      if (bytes[3] !== 255) throw new Error("Missing solid button color: " + color);
      return "#" + Array.from(bytes.slice(0, 3), n => n.toString(16).padStart(2, "0")).join("");
    }
    };
    for (const { id, mode, palette } of themes.THEME_PRESETS) {
      themes.applyThemeConfig({ ...themes.DEFAULT_THEME_CONFIG, presetId: id,
        accentOverride: mode === "dark" ? "#ffffff" : null });
      for (const button of document.querySelectorAll("button")) {
        if (mode === "light" && button.textContent === "Primary") continue;
        const style = getComputedStyle(button);
        const bg = hex(style.backgroundColor);
        const fg = hex(style.color);
        if (themes.contrastRatio(bg, fg) < 4.5 ||
            (mode === "dark" ? themes.isHexLight(bg) : bg !== palette.ink.toLowerCase())) {
          failures.push([id, button.textContent, bg, fg].join(" "));
        }
      }
    }
    return failures;
  });
  assert.deepEqual(failures, []);
});
