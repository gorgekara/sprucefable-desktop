import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { createElement, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Sidebar } from "../src/client/components/Sidebar";

test("sidebar usage is hidden until opened and dismisses on Escape, outside click or provider selection", t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  const { document } = window;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => null, setItem: () => {} },
  });
  Object.assign(globalThis, { window, document });
  const main = document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const provider = t.mock.fn();
  const props = {
    open: true, grouped: true, activeView: "chat", projects: [], threads: [],
    pendingPermissionThreadIds: new Set(), forumByThread: {}, onOpenProviderModal: provider,
    providersList: ["codex", "antigravity"].map((providerId, i) => ({
      providerId, authenticated: true, acpConnected: true,
      quotaGroups: [{ buckets: [{ remainingFraction: i ? 0.1 : 0.77 }] }],
    })),
  } as unknown as ComponentProps<typeof Sidebar>;
  flushSync(() => root.render(createElement(Sidebar, props)));
  const trigger = main.querySelector<HTMLButtonElement>('[aria-label="Provider usage"]')!;
  const show = () => flushSync(() => trigger.click());
  const closed = () => assert.equal(main.querySelector('[role="dialog"]'), null);
  closed();
  assert.doesNotMatch(main.innerHTML, /Customize app theme|Switch to (light|dark) mode|77%/);
  show();
  assert.match(main.textContent!, /77%/);
  assert.match(main.textContent!, /10%/);
  flushSync(() => document.dispatchEvent(Object.assign(new window.Event("keydown"), { key: "Escape" })));
  closed();
  show();
  flushSync(() => main.dispatchEvent(new window.Event("pointerdown", { bubbles: true })));
  closed();
  show();
  flushSync(() => main.querySelector<HTMLButtonElement>('[role="dialog"] button')!.click());
  closed();
  assert.deepEqual(provider.mock.calls[0].arguments, ["codex"]);
});
