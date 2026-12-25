import { setTimeout as sleep } from "node:timers/promises";
import { providers } from "./fixture.mjs";
import { isDeepStrictEqual } from "node:util";
const now = () => Math.round(performance.now());
const frames = (page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
export function describeError(e) {
  return e.message.replaceAll(/\x1B\[[0-9;]*m/g, "").slice(0, 360);
}
export async function journey(browser, origin, p, r, debug) {
  const { id, width, height, reduce, scheme, job, size, delay } = p;
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: scheme,
    reducedMotion: reduce ? "reduce" : "no-preference",
    serviceWorkers: "block",
  });
  const thread = "t" + size,
    draft = "Verify the receipt for " + p.role + " case " + id + ".",
    next = "Keep this separate, case " + id + ".";
  const page = await context.newPage(),
    posts = [];
  page.setDefaultTimeout(4500);
  r.exceptions = [];
  page.on("pageerror", (e) => r.exceptions.push(describeError(e)));
  let projectsFail = job === "restore",
    threadFail = job === "switch",
    attempt = 0,
    openGate;
  const gate = new Promise((resolve) => (openGate = resolve));
  await page.routeWebSocket("**/ws", () => {});
  await page.route("**/*", async (route) => {
    const req = route.request(),
      { pathname: path, origin: base } = new URL(req.url());
    if (base !== origin) return route.abort();
    if (!path.startsWith("/api/")) return route.continue();
    if (debug === "network") console.log(id, req.method(), path);
    if (job === "restore" && /voice\/status|forum\/topics/.test(path)) {
      r.deferred = (r.deferred || 0) + 1;
      await gate;
    }
    // Apply the same per-read latency to the bounded transcript endpoint. Message POSTs are unchanged.
    if (delay && (/^\/api\/(projects|providers|projects\/proj\/threads|threads\/[^/]+)$/.test(path)
      || (req.method() === "GET" && /^\/api\/threads\/[^/]+\/messages$/.test(path))))
      await sleep(delay);
    if (path === "/api/providers") return route.fulfill({ json: providers(job === "setup") });
    if (projectsFail && path === "/api/projects")
      return route.fulfill({ status: 503, json: { error: "Projects offline" } });
    if (threadFail && path === "/api/threads/other")
      return route.fulfill({ status: 503, json: { error: "Thread temporarily offline" } });
    if (req.method() === "POST" && /\/threads\/[^/]+\/messages$/.test(path)) {
      posts.push(req.postDataJSON());
      attempt++;
      if (job === "retry" && attempt === 1) return route.abort();
      if (job === "rejection") {
        await gate;
        return route.fulfill({ status: 422, json: { error: "Request rejected" } });
      }
      await sleep(420);
      const payload = posts[0];
      return route.fulfill({
        json: {
          thread: {
            id: thread,
            projectId: "proj",
            title: "Review payments " + size,
            mode: "default",
            providerId: "codex",
          },
          userMessage: {
            id: payload.clientTurnId,
            threadId: thread,
            content: payload.content,
            role: "user",
            status: "done",
            createdAt: new Date().toISOString(),
            attachments: [],
            toolCalls: [],
            consultations: [],
            thoughts: "",
          },
        },
      });
    }
    return route.continue();
  });
  await page.addInitScript(
    ({ thread, job, draft, scheme, size }) => {
      localStorage.setItem("bldy_active_thread_id", thread);
      localStorage.setItem("bldy_thread_by_project_v1", JSON.stringify({ proj: thread }));
      localStorage.setItem("bldy_right_sidebar_open", String(job === "followup"));
      localStorage.setItem("bldy_theme_v2", scheme);
      if (job === "attachment" || job === "followup") {
        const key = "proj:" + thread;
        const saved = { [key]: draft };
        if (job === "attachment") saved.attachmentNames = { [key]: ["brief.png"] };
        localStorage.setItem("bldy_drafts_v1", JSON.stringify(saved));
      }
      // Record animation-frame gaps, including rendering stalls, with no browser-specific API.
      window.study = { gap: 0, ready: 0, smooth: 0 };
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (o) {
        if (o?.behavior === "smooth" && this.hasAttribute("data-message-id")) window.study.smooth++;
        return original.apply(this, arguments);
      };
      let last = 0;
      const tick = (t) => {
        if (last) window.study.gap = Math.max(window.study.gap, Math.round(t - last));
        last = t;
        if (
          !window.study.ready &&
          document.querySelector('[data-message-id="' + thread + "-" + (size - 1) + '"]')
        )
          window.study.ready = Math.round(performance.now());
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { thread, job, draft, scheme, size },
  );
  const input = page.getByLabel("Message composer", { exact: true }).first();
  const btn = (name) => page.getByRole("button", { name, exact: typeof name === "string" }).first();
  const row = (n) => page.locator('[data-message-id="' + thread + "-" + n + '"]').first();
  const rows = page.locator("[data-message-id]");
  const retry = page.getByRole("button", { name: "Retry", exact: true }).last();
  const nav = () =>
    page.goto(origin + "/?setup=" + (job === "setup" ? 1 : 0), { waitUntil: "domcontentloaded" });
  const center = (el) =>
    el.evaluate((e) => {
      const b = e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    });
  const shot = async (label) => {
    if (debug)
      await page
        .screenshot({ path: debug + "/" + label + "-" + id + ".png", timeout: 1500 })
        .catch(() => {});
  };
  let start = now();
  try {
    r.stage = "navigation";
    await nav();
    if (job === "setup") {
      r.stage = "offline";
      const dialog = page.locator("dialog[open]").first();
      await dialog.getByText("Sign in to Codex").waitFor();
      await frames(page);
      r.setupMs = now() - start;
      Object.assign(
        r,
        await dialog.evaluate((e) => {
          const footer = e.querySelector(".modal-footer").getBoundingClientRect();
          const modes = [...e.querySelectorAll("button[aria-pressed]")];
          return {
            modes: modes.length,
            visibleModes: modes.filter((b) => {
              const box = b.getBoundingClientRect();
              return (
                box.bottom <= footer.top &&
                b.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
              );
            }).length,
            animation: getComputedStyle(e.querySelector(".setup-mark")).animationName,
          };
        }),
      );
      r.focusContained = true;
      for (let i = 0; i < 24; i++) {
        await page.keyboard.press(i < 14 ? "Tab" : "Shift+Tab");
        if (!(await dialog.evaluate((e) => e.contains(document.activeElement)))) r.focusContained = false;
      }
      r.offlineVisible = await center(btn("Continue offline"));
      await btn("Continue offline").click();
      await dialog.waitFor({ state: "hidden" });
    }
    if (job === "restore") {
      r.stage = "projectRetry";
      await retry.waitFor();
      r.falseEmpty = await page.getByText("Add a folder to start").isVisible();
      projectsFail = false;
      start = now();
      await retry.click();
    }
    r.stage = "openThread";
    await row(size - 1).waitFor({ state: "attached" });
    await input.waitFor();
    await frames(page);
    r.initialRows = await rows.count();
    if (job === "find") r.initialNodes = await page.locator("*").count();
    r.readyMs = await page.evaluate(() => window.study.ready);
    r.inputVisible = await center(input);
    r.overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));
    if (job === "restore") {
      r.retryMs = now() - start;
      r.pendingAtReady = r.deferred || 0;
      openGate();
    }
    if (job === "setup") r.success = r.focusContained && r.offlineVisible;
    if (job === "restore") r.success = !r.falseEmpty && r.initialRows === Math.min(size, 60);
    r.stage = job;
    await page.evaluate(() => (window.study.gap = 0));
    start = now();
    if (job === "switch") {
      await input.fill(draft);
      await page.getByText("Other topic", { exact: true }).first().click();
      await page.getByText("Thread temporarily offline").first().waitFor();
      r.canTypeInError = await input.isVisible();
      threadFail = false;
      await retry.click();
      await input.waitFor();
      r.crossThread = !!(await input.inputValue());
      await page
        .getByText("Review payments " + size, { exact: true })
        .first()
        .click();
      await row(size - 1).waitFor();
      await frames(page);
      r.success = !r.canTypeInError && !r.crossThread && (await input.inputValue()) === draft;
    }
    if (job === "draft") {
      await page.keyboard.press("Tab");
      r.firstTab = await page.evaluate(
        () =>
          document.activeElement?.getAttribute("aria-label") ||
          document.activeElement?.textContent?.trim().slice(0, 50) ||
          document.activeElement?.tagName,
      );
      if (r.firstTab !== "Skip to composer") await btn("Skip to composer").focus();
      await page.keyboard.press("Enter");
      await frames(page);
      r.skipWorks = await input.evaluate((e) => document.activeElement === e);
      await input.fill(draft);
      await frames(page);
      await page.reload({ waitUntil: "domcontentloaded" });
      await row(size - 1).waitFor();
      await frames(page);
      r.draftRestored = (await input.inputValue()) === draft;
      r.success = r.skipWorks && r.draftRestored;
    }
    if (job === "attachment") {
      await page
        .getByText(/Reattach brief.png before/)
        .first()
        .waitFor();
      r.warningVisible = await center(btn("Continue without missing files"));
      await input.press("Enter");
      await sleep(140);
      r.blocked = !posts.length && (await input.inputValue()).trim() === draft;
      await btn("Continue without missing files").click();
      await frames(page);
      r.success =
        r.blocked &&
        !posts.length &&
        (await input.inputValue()).trim() === draft &&
        !(await btn("Continue without missing files").isVisible());
    }
    if (job === "retry" || job === "rejection") {
      await input.fill(draft);
      start = now();
      await input.press("Enter");
      const pending = page.getByText("Sending…", { exact: true }).first();
      await pending.waitFor();
      r.feedbackMs = now() - start;
      if (job === "retry") {
        await pending.waitFor({ state: "hidden" });
        await frames(page);
        r.copies = await page.getByText(draft, { exact: true }).count();
        r.identical = !!posts[0]?.clientTurnId && isDeepStrictEqual(posts[0], posts[1]);
        r.success = posts.length === 2 && r.copies === 1 && r.identical && posts[0].content === draft;
      } else {
        await input.fill(next);
        openGate();
        const swap = btn("Swap drafts");
        await swap.waitFor();
        r.preserved = (await input.inputValue()) === next;
        await swap.click();
        r.recovered = (await input.inputValue()) === draft;
        await swap.click();
        r.success = posts.length === 1 && r.preserved && r.recovered && (await input.inputValue()) === next;
      }
    }
    if (job === "history") {
      const more = btn(/Load earlier/);
      await more.scrollIntoViewIfNeeded();
      await frames(page);
      const anchor = row(size - 60),
        y = (await anchor.boundingBox()).y;
      start = now();
      await more.click();
      await row(size - 120).waitFor({ state: "attached" });
      await frames(page);
      r.shift = Math.round(Math.abs((await anchor.boundingBox()).y - y) * 10) / 10;
      r.success = r.shift < 4 && (await rows.count()) === 120;
    }
    if (job === "find") {
      r.shortcut = ["Advanced", "Expert"].includes(p.experience);
      if (r.shortcut) await page.keyboard.press("Control+f");
      else await btn("Find in thread").click();
      const search = page.getByLabel("Search messages in thread");
      await search.fill("ORCHID-417");
      await page.getByRole("search", { name: "Find in thread" }).getByText("1 / 1").waitFor();
      r.matchMs = now() - start;
      r.rendered = await rows.count();
      r.nodes = await page.locator("*").count();
      await page.waitForFunction(
        (selector) => {
          const el = document.querySelector(selector);
          if (!el) return false;
          const b = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        },
        '[data-message-id="' + thread + '-2"]',
      );
      r.foundMs = now() - start;
      r.smooth = await page.evaluate(() => window.study.smooth);
      await search.press("Escape");
      await frames(page);
      r.afterClose = await rows.count();
      r.afterNodes = await page.locator("*").count();
      r.success = await input.evaluate((el) => el === document.activeElement);
    }
    if (job === "followup") {
      const follow = btn("Draft follow-up");
      await follow.waitFor();
      r.followVisible = await center(follow);
      await follow.click();
      await sleep(130);
      const value = await input.inputValue();
      r.keptDraft = value.includes(draft);
      r.hasQuote = value.includes("Checks passed") || value.includes("payment sandbox");
      r.includesOpenIssue = value.includes("payment sandbox");
      r.success = r.hasQuote && r.keptDraft && posts.length === 0;
    }
    if (!["setup", "restore"].includes(job)) r.actionMs = now() - start;
    r.frameGap = await page.evaluate(() => window.study.gap);
    if (!r.success) await shot("check");
    if (job === "rejection" && r.success) {
      // Independent durability check after both drafts have demonstrably survived in-session.
      r.stage = "reopen";
      await sleep(350);
      await page.reload({ waitUntil: "domcontentloaded" });
      await row(size - 1).waitFor();
      await frames(page);
      await sleep(150);
      r.newAfterReload = (await input.inputValue()) === next;
      r.oldAfterReload =
        (await input.inputValue()) === draft ||
        (await page.getByText(draft, { exact: true }).first().isVisible());
      r.swapAfterReload = await btn("Swap drafts").isVisible();
      r.stage = job;
    }
  } catch (e) {
    r.error = describeError(e);
    r.success = false;
    await shot("error");
    if (debug)
      console.log(
        id,
        r.stage,
        r.error,
        (
          await page
            .locator("body")
            .innerText({ timeout: 500 })
            .catch(() => "")
        ).slice(-550),
      );
  } finally {
    openGate();
    r.posts = posts.length;
  }
  try {
    // Independent command test. Use a clean thread after setup or an interrupted interaction.
    if (r.error) {
      await page.goto(origin + "/?setup=0", { waitUntil: "domcontentloaded" });
      await row(size - 1).waitFor();
    }
    const box = page.getByRole("combobox", { name: "Search commands, threads, messages, and projects" });
    await input.focus();
    start = now();
    await page.keyboard.press("Control+k");
    await box.waitFor();
    await frames(page);
    r.paletteMs = now() - start;
    const query = async (q) => {
      const result = page.waitForResponse((resp) => {
        const u = new URL(resp.url());
        return u.pathname === "/api/search" && u.searchParams.get("q") === q;
      });
      await box.fill(q);
      const response = await result;
      await response.finished();
      await frames(page);
      if (!response.ok()) throw Error("Search response " + response.status());
      return page
        .locator("#command-results [role=option]")
        .evaluateAll((opts) =>
          opts.map((o) => o.querySelector(":scope > div > div")?.textContent?.trim() || ""),
        );
    };
    const options = await query(p.query);
    r.rank = options.indexOf(p.target) + 1;
    // Count visible suggestions separately from options that execute in a single selection.
    r.review = r.rank > 0 && await page.locator("#command-option-" + (r.rank - 1)).getAttribute("data-suggested") === "true";
    r.first = options[0] ?? "";
    r.hits = options.length;
    if (debug && !r.rank) await shot("query");
    if (!r.rank) r.secondRank = (await query(p.secondQuery)).indexOf(p.target) + 1;
    const control = p.query === p.target ? options : await query(p.target);
    r.control = control.indexOf(p.target) + 1;
    if (debug && !r.control) console.log(id, p.target, control);
    await page.keyboard.press("Escape");
    await frames(page);
    r.focusBack = await input.evaluate((e) => document.activeElement === e);
  } catch (e) {
    r.paletteError = describeError(e);
    await shot("palette");
  }
  await context.close();
}
