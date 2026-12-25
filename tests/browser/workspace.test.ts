// Run npm run test:ui after installing the Playwright browser binaries.
// Serve the built app with real SQLite transcript routes and no provider processes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { chromium, webkit } from "playwright";
import { createProjectsRouter } from "../../src/server/routes/projects";
import { HarnessDb } from "../../src/server/db";
import { createThreadsRouter } from "../../src/server/routes/threads";

for (const engine of [chromium, webkit]) {
  test(engine.name() + " setup, recovery, paging, retry and evidence", { timeout: 45_000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "spruce-ui-"));
    const saved = process.env.BLDY_DATA_DIR;
    process.env.BLDY_DATA_DIR = dir;
    const db = new HarnessDb();
    t.after(() => {
      db.close();
      if (saved === undefined) delete process.env.BLDY_DATA_DIR;
      else process.env.BLDY_DATA_DIR = saved;
      rmSync(dir, { recursive: true, force: true });
    });
    const createdAt = new Date().toISOString();
    const path = dir;
    db.createProject({
      id: "proj",
      name: "Sample checkout",
      path,
      folders: [path],
      kind: "web",
      description: "",
      isGitRepo: false,
      gitBranch: null,
      storeExpertsInRepo: false,
      createdAt,
      updatedAt: createdAt,
    });
    for (const id of ["other", "t"])
      db.createThread({
        id,
        projectId: "proj",
        title: id === "t" ? "Review payments" : "Other topic",
        providerId: "codex",
        providerSessionId: null,
        model: null,
        thoughtLevel: null,
        mode: "default",
        consultationDepth: "off",
        expertsOnly: false,
        isRunning: false,
        hasUnread: false,
        createdAt,
        updatedAt: createdAt,
      });
    for (let i = 0; i < 1000; i++)
      db.createMessage({
        id: "row" + i,
        threadId: "t",
        role: i % 2 ? "assistant" : "user",
        content:
          i === 999
            ? "Checks passed. The payment sandbox still needs a test."
            : i === 2
              ? "marmalade"
              : "Message " + i,
        thoughts: "",
        attachments: [],
        orchestration: null,
        consultations: [],
        toolCalls: [],
        usage: null,
        status: "done",
        createdAt: new Date(Date.now() - 2000000 + i * 1000).toISOString(),
      });

    const app = express();
    app.use(express.json());
    app.get("/api/developer-mode", (_, res) => res.json({ available: true, enabled: false }));
    app.get("/api/projects", (_, res) => res.json(db.listProjects()));
    app.use(
      "/api",
      createThreadsRouter({
        db,
        wsHub: { listPendingPermissions: () => [], broadcast() {} },
      } as unknown as Parameters<typeof createThreadsRouter>[0])
    );
    // The browser fixture has no terminal service and must not inspect host processes.
    app.get("/api/projects/proj/running-servers", (_, res) => res.json({ servers: [] }));
    app.get("/api/projects/proj/changes", (_, res) =>
      res.json({
        isGitRepo: true,
        branch: "main",
        changes: [{ path: "checkout.tsx", status: "modified", staged: false, diff: "" }],
      })
    );
    app.use(
      "/api",
      createProjectsRouter({
        db,
        providers: { has: (id: string) => ["codex", "antigravity"].includes(id) },
      } as unknown as Parameters<typeof createProjectsRouter>[0])
    );
    app.use(express.static(process.env.BLDY_TEST_CLIENT_DIR ?? "dist/client"));
    const server = app.listen(0, "127.0.0.1");
    t.after(() => {
      server.close();
      server.closeAllConnections();
    });
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const providers = {
      activeProviderId: "antigravity",
      providers: ["antigravity", "codex"].map((id) => ({
        providerId: id,
        providerName: id === "codex" ? "Codex" : "Antigravity",
        installed: id === "codex",
        authenticated: false,
        acpConnected: false,
        models: [{ value: "mock", name: "Mock model" }],
        defaultModel: "mock",
        thoughtLevels: [],
        modes: [],
        commands: [],
        quotaGroups: [],
        authMethods: [],
      })),
    };

    const browser = await engine.launch();
    t.after(() => browser.close());
    const errors: string[] = [];
    const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
    page.setDefaultTimeout(4500);
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.log("PAGE ERROR", e.message);
    });
    await page.addInitScript(() => {
      localStorage.setItem("bldy_active_thread_id", "t");
      localStorage.setItem("bldy_thread_by_project_v1", '{"proj":"t"}');
    });
    await page.route(/\/api\/providers(\?.*)?$/, (route) => route.fulfill({ json: providers }));

    await page.routeWebSocket("**/ws", () => {});
    const dialog = page.locator("dialog");
    const startupReads: string[] = [];
    const traceStartup = (req: import("playwright").Request) => {
      if (req.method() === "GET") startupReads.push(new URL(req.url()).pathname);
    };
    page.on("request", traceStartup);
    const background = ["/api/voice/status", "/api/experts/starter", "/api/archive/count", "/api/automations"];
    const transcriptGate = Promise.withResolvers<void>();
    await page.route(/\/api\/threads\/t(\?|$)/, async route => {
      await transcriptGate.promise;
      await route.continue();
    }, { times: 1 });
    const start = Date.now();
    await page.goto(origin + "/?setup=1", { waitUntil: "domcontentloaded" });
    await dialog.getByText("Sign in to Codex").waitFor();
    console.log("setup usable", Date.now() - start);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await dialog.locator(".setup-mark").evaluate((el) => getComputedStyle(el).animationName),
      "none"
    );

    const visible = await dialog.evaluate((el) => {
      const footer = el.querySelector(".modal-footer")!.getBoundingClientRect();
      return [...el.querySelectorAll("button[aria-pressed]")].map(
        (btn) => btn.getBoundingClientRect().bottom <= footer.top
      );
    });
    assert.deepEqual(visible, [true, true, true, true]);
    for (let i = 0; i < 23; i++) {
      await page.keyboard.press(i < 13 ? "Tab" : "Shift+Tab");
      assert.ok(await dialog.evaluate((e) => e.contains(document.activeElement)));
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await t.waitFor(() => assert.ok(startupReads.includes("/api/threads/t")));
    assert.deepEqual(startupReads.filter(path => background.includes(path)), [],
      "optional services wait for the initial transcript, but setup remains usable");
    transcriptGate.resolve();
    await page.locator('[data-message-id="row999"]').first().waitFor();
    await t.waitFor(() => assert.ok(background.every(path => startupReads.includes(path))));
    page.off("request", traceStartup);
    assert.deepEqual(
      startupReads.filter(path => ["/api/projects", "/api/projects/proj/threads", "/api/threads/t"].includes(path)),
      ["/api/projects", "/api/projects/proj/threads", "/api/threads/t"],
      "one validated startup chain"
    );
    assert.ok(startupReads.indexOf("/api/projects") < startupReads.indexOf("/api/settings/app"));
    const transcript = startupReads.indexOf("/api/threads/t");
    const forum = startupReads.indexOf("/api/projects/proj/forum/topics");
    assert.ok(transcript >= 0 && forum > transcript, "the transcript starts before project panels");
    assert.ok(!startupReads.some(path => /\/(?:AntigravityModal|ExpertsDrawer|ArchiveModal|AddProjectModal|AutomationEditorModal|SpawnSubagentModal)-/.test(path)),
      "closed editors should not load on startup");
    console.log("setup focus, escape OK");
    await page.route("**/api/projects", (route) =>
      route.fulfill({ status: 503, json: { error: "Projects offline" } })
    );
    await page.goto(origin + "/?setup=0");
    const retry = page.getByRole("button", { name: "Retry", exact: true }).last();
    await retry.waitFor();
    assert.ok(!(await page.getByText("Add a folder to start").isVisible()));
    await page.unroute("**/api/projects");
    let slow = true;
    let unblock!: () => void;
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    await page.route(/\/api\/(voice\/status|projects\/proj\/forum\/topics)/, async (route) => {
      if (slow) await gate;
      await route.continue().catch(() => {});
    });
    const initial = Date.now();
    await retry.click();
    const rows = page.locator("[data-message-id]");
    await page.locator('[data-message-id="row999"]').first().waitFor();
    console.log(
      "restore while optional requests are pending",
      Date.now() - initial,
      "ms",
      await rows.count(),
      "rows"
    );
    unblock();
    slow = false;
    assert.equal(await rows.count(), 60);
    // Start from a fresh navigation. Retry leaves the keyboard cursor at its former DOM position.
    await page.reload();
    await page.locator('[data-message-id="row999"]').first().waitFor();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("button", { name: "Skip to composer" });
    assert.equal(await skip.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
    const selected = page.locator(".sidebar-thread-row[data-selected=true] button").first();
    await selected.focus();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await selected.evaluate((el) => getComputedStyle(el).outlineWidth), "2px");
    const mutedStyles = await page.evaluate(() =>
      [
        [...document.querySelectorAll("span")].find((s) =>
          ["⌘N", "Ctrl+N"].includes(s.textContent?.trim() || "")
        ),
        document.querySelector('[data-message-id="row999"] .font-mono'),
      ].map((element) => {
        if (!element) return null;
        const style = getComputedStyle(element);
        return { size: parseFloat(style.fontSize), opacity: style.opacity };
      })
    );
    for (const style of mutedStyles) {
      assert.equal(style?.opacity, "1");
      assert.ok(style && style.size >= 11);
    }

    const older = page.getByRole("button", { name: /Load earlier/ });
    await older.scrollIntoViewIfNeeded();
    const first = page.locator('[data-message-id="row940"]').first();
    const y = (await first.boundingBox()).y;
    await older.click();
    await page.locator('[data-message-id="row880"]').first().waitFor({ state: "attached" });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shift = (await first.boundingBox()).y - y;
    console.log("older shift", shift);
    assert.ok(Math.abs(shift) < 4);
    await page.getByRole("button", { name: "Find in thread" }).click();
    // Hold the first scan past a complete replacement. Its late response
    // must not change the target row, count, focus or reading position.
    const findBox = page.getByLabel("Search messages in thread");
    const slowSearch = /\/api\/threads\/t\/messages\?find=message&/;
    let releaseSearch!: () => void;
    const heldSearch = new Promise<void>(resolve => { releaseSearch = resolve; });
    await page.route(slowSearch, async route => {
      await heldSearch;
      await route.continue().catch(() => {});
    });
    const sent = page.waitForRequest(slowSearch);
    await findBox.fill("message");
    await sent;
    await findBox.fill("marmalade");
    await page.locator('[data-message-id="row2"]').first().waitFor();
    releaseSearch();
    await page.unroute(slowSearch);
    await page.getByRole("search", { name: "Find in thread" }).getByText("1 / 1").waitFor();
    assert.equal(await findBox.inputValue(), "marmalade");
    assert.ok(await rows.count() <= 21);
    await page.getByRole("button", { name: "Back to reading position" }).waitFor();
    await page.keyboard.press("Escape");
    await first.waitFor();
    assert.equal(await rows.count(), 120);
    assert.ok(Math.abs((await first.boundingBox()).y - y) < 4);
    assert.equal(await page.getByLabel("Message composer").evaluate(e => e === document.activeElement), true);
    console.log("search OK");
    await page.route(/\/api\/threads\/other(\?|$)/, (route) =>
      route.fulfill({ status: 503, json: { error: "Thread temporarily offline" } })
    );
    await page.getByText("Other topic", { exact: true }).first().click();
    await page.getByText("Thread temporarily offline").first().waitFor();
    assert.equal(await page.locator("textarea:visible").count(), 0);
    await page.unroute(/\/api\/threads\/other(\?|$)/);
    await retry.click();
    await page.locator("textarea:visible").first().waitFor();
    console.log("thread error recovery OK");
    providers.providers[1].authenticated = true;
    providers.providers[1].acpConnected = true;
    await page.goto(origin + "/?setup=0");
    await page.locator('[data-message-id="row999"]').first().waitFor();
    const input = page.locator("textarea:visible").first();
    const posts: Array<{ clientTurnId: string; content: string }> = [];
    await page.route("**/api/threads/*/messages", async (route) => {
      posts.push(route.request().postDataJSON());
      if (posts.length === 1) return route.abort();
      await new Promise((r) => setTimeout(r, 650));
      const payload = posts[0];
      return route.fulfill({
        json: {
          thread: {
            id: "t",
            projectId: "proj",
            title: "Review payments",
            mode: "default",
            providerId: "codex",
          },
          userMessage: {
            id: payload.clientTurnId,
            threadId: "t",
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
    });
    await input.fill("What did this chat cost?");
    const tip = page.getByRole("button", { name: /Dismiss tip for View thread usage/ });
    await tip.click();
    assert.equal(await input.inputValue(), "What did this chat cost?");
    await input.fill("Just build it.");
    await page.getByRole("button", { name: "Ask first", exact: true }).click();
    assert.match(await input.inputValue(), /Ask me before proceeding/);
    await page.getByRole("button", { name: "Use defaults", exact: true }).click();
    assert.equal(await input.inputValue(), "Just build it.\n\nUse the recommended defaults.");
    assert.equal(posts.length, 0);
    await input.fill("Single delivery test");
    await input.press("Enter");
    await page.getByText("Sending…", { exact: true }).first().waitFor();
    await page.getByText("Sending…", { exact: true }).first().waitFor({ state: "hidden" });
    assert.equal(posts.length, 2);
    assert.ok(posts[0].clientTurnId);
    assert.deepEqual(posts[0], posts[1]);
    assert.equal(await page.getByText("Single delivery test", { exact: true }).count(), 1);
    console.log("optimistic send + retry OK");
    await page.keyboard.press("Control+k");
    const box = page.getByRole("combobox", { name: /Search commands/ });
    for (const [query, label] of [
      ["go back", "Quick Rewind & Git Checkpoints"],
      ["exprts", "Manage Expert Squad & Store"],
      ["serach messages", "Find in Current Thread"],
      ["termainl", "Toggle Local Terminal"],
      ["pick up work", "View or Edit Project Handoff (.bldy/HANDOFF.md)"],
      ["make room for more messages", "Compact Current Thread"],
      ["turn this discussion into a text file", "Export Thread as Markdown"],
      ["bring me up to speed on yesterday's work", "View or Edit Project Handoff (.bldy/HANDOFF.md)"],
      ["I accidentally hid a conversation", "Search Archive"],
      ["can you spend longer thinking before answering", "Switch Model & Reasoning Effort"],
      ["serach this discussion", "Find in Current Thread"],
      ["can you do this on weekdays at 8", "New Scheduled Automation"],
      ["list the key combinations for navigating", "Keyboard Shortcuts"],
      ["make the background white", "Switch Light / Dark Mode"],
      ["fit a longer conversation into this window", "Compact Current Thread"],
    ]) {
      await box.fill(query);
      const top = page.locator("#command-option-0");
      await top.getByText(label, { exact: true }).waitFor();
      assert.equal(await top.getAttribute("data-suggested"), "true");
      await box.press("Enter");
      assert.equal(await box.inputValue(), label, "the first selection must only request review");
    }
    await box.fill("expotr");
    await page.getByRole("button", { name: /Did you mean “export”/ }).click();
    assert.equal(await box.inputValue(), "export");
    await box.fill("how much did we spend on this conversation");
    await page.locator("#command-option-0").getByText("Show Thread Usage & Cost").waitFor();
    await box.press("Enter");
    assert.equal(await box.inputValue(), "Show Thread Usage & Cost");
    await box.press("Escape");
    await page.unroute("**/api/threads/*/messages");
    let rejectSend!: () => void;
    const held = new Promise<void>(resolve => { rejectSend = resolve; });
    await page.route("**/api/threads/*/messages", async route => {
      posts.push(route.request().postDataJSON());
      await held;
      return route.fulfill({ status: 422, json: { error: "Rejected" } });
    });
    await input.fill("Refund check");
    await input.press("Enter");
    await page.getByText("Sending…", { exact: true }).first().waitFor();
    await input.fill("Invoice check");
    rejectSend();
    const swap = page.getByRole("button", { name: "Swap drafts" });
    await swap.waitFor();
    await page.reload();
    await swap.waitFor();
    assert.equal(await input.inputValue(), "Invoice check");
    await swap.click();
    assert.equal(await input.inputValue(), "Refund check");
    await page.reload();
    await swap.waitFor();
    assert.equal(await input.inputValue(), "Refund check");
    await page.getByRole("button", { name: "Discard unsent draft" }).click();
    await page.reload();
    await input.waitFor();
    assert.equal(await input.inputValue(), "Refund check");
    assert.equal(await swap.isVisible(), false);
    assert.equal(posts.length, 3);
    await input.fill("What did this chat cost?");
    await page.waitForTimeout(450);
    assert.equal(await tip.isVisible(), false);
    await input.fill("");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => localStorage.setItem("bldy_right_sidebar_open", "true"));
    await page.goto(origin + "/?setup=0");
    await page.getByText("View source", { exact: true }).first().waitFor();
    await page.getByRole("button", { name: "Dismiss this follow-up" }).click();
    await page.reload();
    await page.locator('[data-message-id="row999"]').first().waitFor();
    assert.equal(await page.getByRole("button", { name: "Draft follow-up" }).isVisible(), false);

    await page
      .getByRole("tab", { name: /Changes/ })
      .first()
      .click();
    await page.setViewportSize({ width: 960, height: 640 });
    await page.getByText("Latest reply · View source").waitFor();
    const commit = page.getByLabel("Git commit message");
    await commit.waitFor();
    assert.equal(await commit.getAttribute("placeholder"), "Commit message");
    assert.ok(await page.locator("button[type=submit] kbd").filter({ hasText: "↵" }).first().isVisible());

    await page.getByText("Latest reply · View source").click();
    await page.getByText("Latest reply · View source").waitFor({ state: "hidden" });
    console.log("summary and changes OK");
    const loadSettings = page.waitForResponse(/\/assets\/AntigravityModal-[^/]+\.js$/);
    await page.getByRole("button", { name: "Settings", exact: false }).first().click();
    assert.ok((await loadSettings).ok(), "settings load on demand");
    await page.getByRole("tab", { name: /General/i }).first().click();
    const developer = page.getByRole("switch", { name: "Developer Mode" });
    await developer.waitFor();
    assert.equal(await developer.getAttribute("aria-checked"), "false");
    assert.ok(await developer.isEnabled());
    await page
      .getByRole("tab", { name: /Providers/i })
      .first()
      .click();
    const access = page.getByRole("group", { name: /Provider access/ });
    await access.getByLabel("Codex").uncheck();
    await t.waitFor(() => assert.deepEqual(db.getProject("proj")!.allowedProviderIds, ["antigravity"]));
    await page.keyboard.press("Escape");
    await page.getByText("Review project access").first().waitFor();
    // A failed first import must leave the current workspace intact.
    const loadedAt = await page.evaluate(() => performance.timeOrigin);
    await page.route("**/assets/ArchiveModal-*.js", route => route.abort(), { times: 1 });
    await page.keyboard.press("Control+k");
    await box.fill("Search Archive");
    await box.press("Enter");
    const failure = page.getByRole("dialog", { name: "Couldn’t load this dialog." });
    await failure.getByRole("button", { name: "Retry" }).click();
    await failure.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Close archive", exact: true }).click();
    await page.getByText("Review project access").first().waitFor();
    assert.equal(await page.evaluate(() => performance.timeOrigin), loadedAt);
    assert.deepEqual(errors, []);
  });
}
