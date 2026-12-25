import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import React from "react";
import { parseHTML } from "linkedom";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { RestoreDialog } from "../src/client/components/RestoreDialog";
import { api } from "../src/client/lib/api";

function mountDialog(t: import("node:test").TestContext) {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  const { document } = window;
  Object.assign(globalThis, { window, document });
  const dialogProto = Object.getPrototypeOf(document.createElement("dialog"));
  Object.assign(dialogProto, {
    showModal() {
      this.setAttribute("open", "");
    },
    close() {
      this.removeAttribute("open");
    },
  });
  const main = document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await setImmediate();
    await setImmediate();
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  return { root, main };
}

test("missing history route explains restart and retries without writing", async (t) => {
  const { root, main } = mountDialog(t);
  let ready = false;
  const history = t.mock.method(api, "restoreHistory", async () => {
    if (!ready) throw new Error("API route not found.");
    return [];
  });
  const write = t.mock.method(api, "restoreGitCheckpointDirect", async () => assert.fail());
  flushSync(() => root.render(
    <RestoreDialog request={{ threadId: "test" }} onClose={() => assert.fail()} onUndo={() => assert.fail()} />
  ));
  for (let i = 0; i < 20 && !main.querySelector('[role="alert"]'); i++) await setImmediate();
  assert.match(main.textContent!, /View → Restart Local Server/);
  assert.doesNotMatch(main.textContent!, /API route not found|No file restores/);
  ready = true;
  flushSync(() => main.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  for (let i = 0; i < 20 && !main.textContent?.includes("No file restores"); i++) await setImmediate();
  assert.match(main.textContent!, /No file restores/);
  assert.equal(history.mock.callCount(), 2);
  assert.equal(write.mock.callCount(), 0);
});

test("restore preview opens with no selected files, warns about chat rewind, and cancel never writes", async (t) => {
  const { root, main } = mountDialog(t);
  const preview = t.mock.method(api, "previewRestore", async () => ({
    checkout: "/repo/app",
    revision: "12345678",
    previewToken: "preview",
    files: [{ path: "notes", action: "remove", staged: true, diff: "-My notes" }],
  }));
  const direct = t.mock.method(api, "restoreGitCheckpointDirect", () => {
    throw new Error("Unexpected write");
  });
  const choose = t.mock.fn();
  const close = t.mock.fn();
  flushSync(() =>
    root.render(
      <RestoreDialog
        request={{ threadId: "test", messageId: "msg", choose, rewind: true }}
        onClose={close}
        onUndo={() => assert.fail()}
      />
    )
  );
  for (let i = 0; i < 20 && !main.querySelector("input"); i++) await setImmediate();
  assert.equal(preview.mock.callCount(), 1);
  assert.ok(main.querySelector("dialog[open]"));
  assert.match(main.textContent!, /Rewinding will also remove/);
  assert.match(main.textContent!, /Staged/);
  assert.match(main.textContent!, /-My notes/);
  assert.ok(!main.querySelector<HTMLInputElement>("input")!.checked);
  const [cancel, apply] = main.querySelectorAll("button");
  assert.equal(cancel.textContent, "Cancel");
  assert.ok(apply.disabled);
  const box = main.querySelector<HTMLInputElement>("input")!;
  flushSync(() => {
    box.checked = true;
    box.click();
  });
  assert.equal(apply.textContent, "Restore 1 file & rewind");
  assert.equal(apply.disabled, false);
  flushSync(() => cancel.click());
  assert.equal(close.mock.callCount(), 1);
  assert.equal(close.mock.calls[0].arguments.length, 0);
  assert.equal(choose.mock.callCount(), 0);
  assert.equal(direct.mock.callCount(), 0);
});
