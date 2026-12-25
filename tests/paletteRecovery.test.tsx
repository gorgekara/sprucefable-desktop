import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { parseHTML } from "linkedom";
import { api } from "../src/client/lib/api";
import { CommandPalette } from "../src/client/components/CommandPalette";

test("palette distinguishes offline search from no matches and cancels retry on close", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document, requestAnimationFrame: () => 1 });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const main = document.querySelector("main")!;
  const root = createRoot(main, { onUncaughtError: console.error });
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    for (const key of ["window", "document", "requestAnimationFrame"]) Reflect.deleteProperty(globalThis, key);
  });
  const signals: AbortSignal[] = [];
  t.mock.method(api, "searchGlobal", async (_q: string, _limit: number, signal: AbortSignal) => {
    signals.push(signal);
    if (signals.length === 1) throw new Error("offline");
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  function render(open: boolean) {
    const props = { open, projects: [], threads: [], initialQuery: "zzzzmissing" } as React.ComponentProps<typeof CommandPalette>;
    flushSync(() => root.render(<CommandPalette {...props} />));
  }
  render(true);
  await t.waitFor(() => assert.match(document.body.textContent!, /Couldn’t search across projects/));
  assert.doesNotMatch(document.body.textContent!, /No matches/);
  flushSync(() => document.body.querySelector<HTMLButtonElement>("[data-palette-retry]")!.click());
  await t.waitFor(() => assert.equal(signals.length, 2));
  assert.equal(signals[1].aborted, false);
  render(false);
  assert.equal(signals[1].aborted, true);
});
