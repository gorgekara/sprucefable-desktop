import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { parseHTML } from "linkedom";
import React from "react";
import type { MessageAttachment, ProviderStatus, Thread } from "../src/shared/types";

const connected = {
  providerId: "antigravity", providerName: "Antigravity", installed: true, authenticated: true, acpConnected: true,
  defaultModel: "fast", models: [{ value: "fast", name: "Demo Fast" }], thoughtLevels: [], quotaGroups: [],
};

async function mountComposer(t: TestContext) {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  const globals = {
    window, document: window.document,
    HTMLMediaElement: window.HTMLMediaElement,
    MutationObserver: window.MutationObserver,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, text: string) => saved.set(key, text),
      removeItem: (key: string) => saved.delete(key),
    },
  });
  Object.assign(globalThis, globals);
  window.HTMLElement.prototype.scrollIntoView = () => {};
  // React detects input event support at import time.
  Object.defineProperty(window.document, "oninput", { value: null });
  const { createRoot } = await import("react-dom/client");
  const { ChatCanvas } = await import("../src/client/components/ChatCanvas");
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
    for (const key in globals) Reflect.deleteProperty(globalThis, key);
    Reflect.deleteProperty(window.HTMLElement.prototype, "scrollIntoView");
  });
  const project = { id: "a", name: "A", path: "/a", kind: "web" };
  return { root, project, main, ChatCanvas, saved };
}

test("composer reserves IME keys and ignores held action shortcuts", async (t) => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const onUpdateThreadPrefs = t.mock.fn();
  const props = {
    project, projects: [project], thread: null, messages: [], experts: [], pendingPermissions: [],
    draftPrefs: { mode: "default" }, injectedDraft: { id: 1, text: "/clear" }, onUpdateThreadPrefs,
  } as React.ComponentProps<typeof ChatCanvas>;
  flushSync(() => root.render(<ChatCanvas {...props} />));
  const composer = main.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message composer"]')!;
  await t.waitFor(() => assert.equal(composer.value, "/clear"));
  flushSync(() => composer.click());
  function press(key: string, props: Partial<KeyboardEvent> = {}) {
    const event = Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key, ...props });
    flushSync(() => composer.dispatchEvent(event));
    return event.defaultPrevented;
  }
  assert.equal(press("ArrowDown", { isComposing: true }), false);
  assert.equal(press("Enter", { keyCode: 229 }), false);
  assert.equal(press("Tab", { shiftKey: true, isComposing: true }), false);
  assert.equal(press("Enter", { repeat: true }), true);
  assert.equal(composer.value, "/clear");
  assert.equal(press("ArrowDown"), true);
  assert.equal(press("Escape"), true);
  assert.equal(press("Tab", { shiftKey: true, repeat: true }), false);
  assert.equal(press("Tab", { shiftKey: true }), false);
  assert.equal(press("Tab", { shiftKey: true }), false);
  assert.equal(onUpdateThreadPrefs.mock.callCount(), 0);
  assert.equal(press("Enter", { shiftKey: true, repeat: true }), false);
});

async function pendingSend(t: TestContext) {
  const { root, project, main, ChatCanvas, saved } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const pending = Promise.withResolvers<void>();
  let created: ((id: string) => void) | undefined;
  const onSendMessage = t.mock.fn((_payload: unknown, onCreated?: (id: string) => void) => {
    created = onCreated;
    return pending.promise;
  });
  let id = 0;
  async function render(threadId: string | null, text?: string) {
    const props = {
      project, projects: [project], messages: [], experts: [], pendingPermissions: [],
      thread: threadId ? { id: threadId, title: "Thread", projectId: project.id } : null,
      providerStatus: connected, draftPrefs: { mode: "default" }, onSendMessage,
      injectedDraft: text ? {
        id: ++id, text,
        attachments: [{ id: text, kind: "file", name: text + ".txt", sizeBytes: 20, url: "", mimeType: "text/plain" }],
      } : null,
    } as React.ComponentProps<typeof ChatCanvas>;
    flushSync(() => root.render(<ChatCanvas {...props} />));
    if (text) await t.waitFor(() => checkDraft(text));
  }
  function checkDraft(text: string) {
    assert.equal(main.querySelector("textarea")?.value, text);
    assert.deepEqual(Array.from(main.querySelectorAll('[aria-label^="Remove "]'), (el) =>
      el.getAttribute("aria-label")), ["Remove " + text + ".txt"]);
  }
  function click(selector: string) {
    const button = main.querySelector<HTMLButtonElement>(selector);
    assert.ok(button);
    flushSync(() => button.click());
  }
  await render(null, "original");
  click('[aria-label="Send message"]');
  assert.equal(onSendMessage.mock.callCount(), 1);
  assert.equal(main.querySelector("textarea")?.value, "");
  return {
    main, render, saved, checkDraft, ...pending,
    promote: (threadId: string) => created!(threadId),
    swap: () => click('button:has(+ [aria-label="Discard unsent draft"])'),
  };
}

test("a failed send keeps both drafts and their files separate", async (t) => {
  const send = await pendingSend(t);
  await send.render(null, "newer");
  send.reject(new Error("Offline"));
  await t.waitFor(() => assert.match(send.main.textContent!, /Swap drafts/));
  send.checkDraft("newer");
  send.swap();
  send.checkDraft("original");
  send.swap();
  send.checkDraft("newer");
});

test("a late success does not delete the next draft after a switch", async (t) => {
  const send = await pendingSend(t);
  await send.render(null, "newer");
  await send.render("other", "unrelated");
  send.resolve();
  await t.waitFor(() => assert.ok(send.main.querySelector('[aria-label="Send message"]:not([disabled])')));
  assert.equal(JSON.parse(send.saved.get("bldy_drafts_v1")!)["a:__new__"], "newer");
  await send.render(null);
  await t.waitFor(() => send.checkDraft("newer"));
});

test("failed first send restores only to the thread actually created", async (t) => {
  const send = await pendingSend(t);
  await send.render("other", "unrelated");
  send.promote("created");
  send.reject(new Error("Offline"));
  await t.waitFor(() => assert.ok(send.main.querySelector('[aria-label="Send message"]:not([disabled])')));
  send.checkDraft("unrelated");
  assert.doesNotMatch(send.main.textContent!, /Offline|Unsent draft/);
  await send.render("created");
  await t.waitFor(() => send.checkDraft("original"));
});

test("a failed send restores the active draft immediately if still empty", async (t) => {
  const send = await pendingSend(t);
  send.reject(new Error("Offline"));
  await t.waitFor(() => send.checkDraft("original"));
  assert.match(send.main.textContent!, /Offline/);
  assert.doesNotMatch(send.main.textContent!, /Swap drafts/);
  assert.equal(JSON.parse(send.saved.get("bldy_drafts_v1")!)["a:__new__"], "original");
});

test("an inactive draft collision stays with its own thread", async (t) => {
  const send = await pendingSend(t);
  await send.render(null, "newer");
  await send.render("other", "unrelated");
  send.reject(new Error("Offline"));
  await t.waitFor(() => assert.ok(send.main.querySelector('[aria-label="Send message"]:not([disabled])')));
  send.checkDraft("unrelated");
  assert.doesNotMatch(send.main.textContent!, /Offline|Unsent draft/);
  await send.render(null);
  await t.waitFor(() => send.checkDraft("newer"));
  send.swap();
  send.checkDraft("original");
});

test("queue uses one compact row, keeps attachment counts accessible and preserves overflow controls", async t => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const queuedCommands = ["First", "Second", "", "Fourth"].map((content, i) => ({
    id: String(i), content, attachments: i === 0 ? [] : [{}, {}],
  }));
  const render = (length: number) => {
    const props = {
      project, projects: [project], thread: null, messages: [], experts: [], pendingPermissions: [],
      draftPrefs: { mode: "default" }, queuedCommands: queuedCommands.slice(0, length),
    } as React.ComponentProps<typeof ChatCanvas>;
    flushSync(() => root.render(<ChatCanvas {...props} />));
  };
  render(0);
  assert.equal(main.querySelector(".composer-queue"), null);
  render(2);
  const tray = main.querySelector(".composer-queue")!;
  const shell = main.querySelector(".composer-shell")!;
  assert.ok(shell.contains(tray));
  assert.ok(shell.contains(main.querySelector('[aria-label="Message composer"]')));
  assert.doesNotMatch(tray.textContent!, /Queued|2 attachments/);
  assert.match(tray.textContent!, /Paused/);
  assert.equal(tray.querySelector(".composer-queue-row span")?.textContent, "1");
  assert.ok(tray.querySelector('[aria-label="Position 2, 2 attachments"] svg'));
  render(4);
  assert.equal(tray.querySelectorAll(".composer-queue-row").length, 3);
  assert.match(tray.textContent!, /2 attachments/);
  flushSync(() => tray.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click());
  assert.match(tray.textContent!, /Fourth/);
  flushSync(() => tray.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')!.click());
  assert.doesNotMatch(tray.textContent!, /Fourth/);
});

test("approvals apply only to the focused request and full access requires confirmation", async t => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const onUpdateThreadPrefs = t.mock.fn();
  const onRespondPermission = t.mock.fn(async () => {});
  const onRequestConfirm = t.mock.fn();
  const options = [
    { optionId: "session", kind: "allow_always", name: "Allow for session" },
    { optionId: "yes", kind: "allow_once", name: "Allow" },
    { optionId: "no", kind: "reject_once", name: "Deny" },
  ];
  const props = {
    project, projects: [project], thread: { id: "tid", mode: "default" }, messages: [], experts: [],
    draftPrefs: { mode: "default" }, onUpdateThreadPrefs, onRespondPermission, onRequestConfirm,
    pendingPermissions: ["one", "two"].map((requestId, i) => ({
      requestId, threadId: "tid", title: "Edit", options: i ? options : options.slice(0, 1),
    })),
  } as unknown as React.ComponentProps<typeof ChatCanvas>;
  flushSync(() => root.render(<ChatCanvas {...props} />));
  const [first, second] = main.querySelectorAll('[role="alert"]');
  let focused: Element | null = main.querySelector("textarea");
  Object.defineProperty(window.document, "activeElement", { configurable: true, get: () => focused });
  function press(key: string, extra = {}) {
    const event = Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key, ...extra });
    flushSync(() => focused!.dispatchEvent(event));
    return event.defaultPrevented;
  }
  for (const key of ["a", "y", "n"]) assert.equal(press(key), false);
  focused = first.querySelector("button");
  assert.equal(press("y"), false);
  focused = second.querySelector("button");
  assert.equal(press("a"), false);
  assert.equal(press("y", { repeat: true }), false);
  assert.equal(press("y", { metaKey: true, shiftKey: true }), false);
  assert.equal(onRespondPermission.mock.callCount(), 0);
  assert.equal(onUpdateThreadPrefs.mock.callCount(), 0);
  assert.equal(press("y"), true);
  assert.deepEqual(onRespondPermission.mock.calls[0].arguments, ["two", "yes"]);
  flushSync(() => first.querySelector<HTMLButtonElement>('[title^="Approve this"]')!.click());
  assert.equal(onUpdateThreadPrefs.mock.callCount(), 0);
  assert.equal(onRequestConfirm.mock.callCount(), 1);
  assert.equal(onRequestConfirm.mock.calls[0].arguments[0].focusCancel, true);
  onRequestConfirm.mock.calls[0].arguments[0].onConfirm();
  assert.deepEqual(onUpdateThreadPrefs.mock.calls[0].arguments, [{ mode: "bypass", expertsOnly: false }]);
});

test("a signed-out thread keeps the selected provider and draft until an explicit switch", async t => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const onSendMessage = t.mock.fn(async () => {});
  const onUpdateThreadPrefs = t.mock.fn();
  const onOpenAntigravityModal = t.mock.fn();
  const codex = {
    ...connected, providerId: "codex", providerName: "Codex", authenticated: false,
    defaultModel: "unavailable", models: [],
  };
  const props = {
    project, projects: [project], messages: [], experts: [], pendingPermissions: [],
    thread: { id: "tid", providerId: "codex", model: "gpt-5.4" },
    draftPrefs: { mode: "default", providerId: connected.providerId, model: "fast" },
    providerStatus: connected, providersList: [connected, codex],
    injectedDraft: { id: 1, text: "private draft" },
    onSendMessage, onUpdateThreadPrefs, onOpenAntigravityModal,
  } as unknown as React.ComponentProps<typeof ChatCanvas>;
  flushSync(() => root.render(<ChatCanvas {...props} />));
  await t.waitFor(() => assert.equal(main.querySelector("textarea")?.value, "private draft"));
  const send = () => flushSync(() => main.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click());
  const model = () => main.querySelector('[aria-label^="Model and reasoning effort"]')!;
  assert.equal(model().textContent, "gpt-5.4");
  assert.match(model().getAttribute("aria-label")!, /Codex/);
  assert.match(main.textContent!, /Sign in to Codex/);
  send();
  assert.equal(onOpenAntigravityModal.mock.callCount(), 1);
  assert.equal(onSendMessage.mock.callCount(), 0);
  assert.equal(onUpdateThreadPrefs.mock.callCount(), 0);
  assert.equal(main.querySelector("textarea")?.value, "private draft");
  const switchButton = Array.from(main.querySelectorAll("button")).find(b => b.textContent?.startsWith("Switch to Antigravity"));
  flushSync(() => switchButton!.click());
  const chosen = onUpdateThreadPrefs.mock.calls[0].arguments[0];
  assert.equal(chosen.providerId, "antigravity");
  assert.equal(chosen.model, "fast");
  flushSync(() => root.render(<ChatCanvas {...props} thread={{ ...props.thread!, ...chosen }} />));
  assert.equal(model().textContent, "Demo Fast");
  assert.match(model().getAttribute("aria-label")!, /Antigravity/);
  send();
  assert.equal(onSendMessage.mock.callCount(), 1);
  assert.equal(onSendMessage.mock.calls[0].arguments[0].providerId, "antigravity");
  assert.equal(onSendMessage.mock.calls[0].arguments[0].model, "fast");
  await t.waitFor(() => assert.equal(main.querySelector("textarea")?.value, ""));
});

test("an unknown saved model cannot fall through to another provider or shared model ID", async () => {
  const { resolveComposerProvider } = await import("../src/client/lib/composerProvider");
  const codex = { ...connected, providerId: "codex", providerName: "Codex", models: [{ value: "other", name: "Other" }], defaultModel: "other" };
  const select = (model: string | null, overrides = {}) =>
    resolveComposerProvider({ providerId: "codex", model, thoughtLevel: null }, "antigravity",
      [connected, { ...codex, ...overrides }] as ProviderStatus[]);
  assert.equal(select("fast").issue, "Model unavailable");
  assert.equal(select("fast").modelName, "fast");
  assert.equal(select("other", { acpConnected: false }).issue, "Disconnected");
  assert.equal(select(null).model, "other");
  assert.equal(select(null).issue, null);
});

test("new users can discover commands and dismiss the hint across drafts", async t => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const props = {
    project, projects: [project], messages: [], experts: [], pendingPermissions: [],
    thread: null, draftPrefs: { mode: "default" }, providerStatus: connected,
  } as React.ComponentProps<typeof ChatCanvas>;
  const render = () => flushSync(() => root.render(<ChatCanvas {...props} />));
  render();
  assert.match(main.querySelector("#composer-commands")!.textContent!, /\/ commands .*@ files or experts .*⌘K/);
  flushSync(() => main.querySelector<HTMLButtonElement>('[aria-label="Dismiss composer tips"]')!.click());
  flushSync(() => root.render(null));
  render();
  assert.equal(main.querySelector("#composer-commands"), null);
});

test("draft reload asks for reattachment without trusting stored paths or sending incomplete prompts", async t => {
  const { root, project, main, ChatCanvas, saved } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const onSendMessage = t.mock.fn(async () => {});
  const props = {
    project, projects: [project], messages: [], experts: [], pendingPermissions: [],
    thread: null, draftPrefs: { mode: "default" }, providerStatus: connected, onSendMessage,
  } as React.ComponentProps<typeof ChatCanvas>;
  const file = {
    id: "private-handle", kind: "file" as const, name: "notes.md", mimeType: "text/plain",
    sizeBytes: 3, url: "/api/private-url", localPath: "/private/path/notes.md", workspacePath: "private/path/notes.md",
  };
  const render = (draft?: typeof props.injectedDraft, thread = false) => flushSync(() => root.render(
    <ChatCanvas {...props} injectedDraft={draft} thread={thread ? { id: "other" } as Thread : null} />
  ));
  render({ id: 7, text: "Review these", attachments: [file] });
  await t.waitFor(() => assert.equal(main.querySelector("textarea")?.value, "Review these"));
  window.dispatchEvent(new window.Event("pagehide"));
  const raw = saved.get("bldy_drafts_v1")!;
  assert.match(raw, /notes\.md/);
  assert.doesNotMatch(raw, /private/);
  flushSync(() => root.render(null));
  render();
  assert.match(main.textContent!, /Reattach notes.md/);
  assert.equal(main.querySelector('[aria-label="Remove notes.md"]'), null);
  assert.ok(main.querySelector('[aria-label="Send message"][disabled]'));
  const event = Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" });
  flushSync(() => main.querySelector("textarea")!.dispatchEvent(event));
  assert.equal(onSendMessage.mock.callCount(), 0);
  render(undefined, true);
  assert.doesNotMatch(main.textContent!, /notes.md/);
  render();
  assert.match(main.textContent!, /Reattach notes.md/);
  render({ id: 8, text: "", attachments: [file], append: true });
  await t.waitFor(() => assert.ok(main.querySelector('[aria-label="Remove notes.md"]')));
  assert.doesNotMatch(main.textContent!, /Reattach/);
  assert.ok(main.querySelector('[aria-label="Send message"]:not([disabled])'));
});

test("duplicate missing names and attachment-only drafts remain visible alongside legacy text", async t => {
  const { saved } = await mountComposer(t);
  const { persistDraftTexts, loadPersistedDraftTexts, missingAttachments } = await import("../src/client/lib/composerDrafts");
  saved.set("bldy_drafts_v1", JSON.stringify({ "b:tid": "legacy text" }));
  const drafts = loadPersistedDraftTexts();
  const file = { name: "/private/path/notes.md" } as MessageAttachment;
  drafts.set("a:tid", { text: "", attachments: [file, file] });
  persistDraftTexts(drafts, "a:tid", "");
  assert.doesNotMatch(saved.get("bldy_drafts_v1")!, /private/);
  const restored = loadPersistedDraftTexts();
  assert.equal(restored.get("b:tid")?.text, "legacy text");
  const names = restored.get("a:tid")!.expectedFiles!;
  assert.deepEqual(names, ["notes.md", "notes.md"]);
  assert.deepEqual(missingAttachments(names, [file]), ["notes.md"]);
  restored.delete("a:tid");
  persistDraftTexts(restored, "a:tid", "");
  assert.equal(loadPersistedDraftTexts().has("a:tid"), false);
});

test("the routing picker previews matches only on demand, outside the permissions menu", async t => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const { api } = await import("../src/client/lib/api");
  const preview = t.mock.method(api, "previewExperts", async () => [
    { slug: "ux", name: "Design", reason: "Matched checkout" },
  ]);
  const onUpdateThreadPrefs = t.mock.fn();
  const props = {
    project, projects: [project], messages: [], experts: [], pendingPermissions: [],
    thread: null, draftPrefs: { mode: "default", consultationDepth: "auto_fast" },
    providerStatus: connected, injectedDraft: { id: 1, text: "Review checkout" }, onUpdateThreadPrefs,
  } as React.ComponentProps<typeof ChatCanvas>;
  flushSync(() => root.render(<ChatCanvas {...props} />));
  await t.waitFor(() => assert.equal(main.querySelector("textarea")?.value, "Review checkout"));
  const trigger = main.querySelector<HTMLButtonElement>('[aria-label^="Expert routing and preview"]')!;
  assert.match(trigger.textContent!, /ExpertsAuto/);
  assert.equal(preview.mock.callCount(), 0);
  // Permissions now live inside the model selector footer, keeping the composer bar uncluttered
  assert.equal(main.querySelector('[aria-label^="Permissions for this thread"]'), null);
  assert.equal(main.querySelector('[aria-label*="Voice dictation"]'), null);
  assert.ok(main.querySelector('[aria-label^="Talk hands-free"]'));
  flushSync(() => trigger.click());
  await t.waitFor(() => assert.match(document.body.textContent!, /Design · Matched checkout/));
  assert.deepEqual(preview.mock.calls[0].arguments.slice(0, 3), ["a", "Review checkout", "auto_fast"]);
  const solo = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(b => b.textContent?.startsWith("Solo"));
  flushSync(() => solo!.click());
  assert.deepEqual(onUpdateThreadPrefs.mock.calls[0].arguments, [{ consultationDepth: "off" }]);
});

test("the command palette offers an explicit route back to the current composer", async t => {
  const { root, project } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const { CommandPalette } = await import("../src/client/components/CommandPalette");
  const onFocusComposer = t.mock.fn();
  const onClose = t.mock.fn();
  const props = {
    open: true, projects: [project], activeProjectId: project.id, threads: [],
    onFocusComposer, onClose,
  } as React.ComponentProps<typeof CommandPalette>;
  flushSync(() => root.render(<CommandPalette {...props} />));
  const focus = Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Focus composer"));
  assert.ok(focus);
  flushSync(() => focus.click());
  assert.equal(onFocusComposer.mock.callCount(), 1);
  assert.equal(onClose.mock.callCount(), 1);
});

test("full access from the new-thread picker waits for explicit thread confirmation", async t => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const onUpdateThreadPrefs = t.mock.fn();
  const onRequestConfirm = t.mock.fn();
  const props = {
    project, projects: [project], messages: [], experts: [], pendingPermissions: [],
    thread: null, draftPrefs: { mode: "default" }, providerStatus: connected,
    onUpdateThreadPrefs, onRequestConfirm,
  } as React.ComponentProps<typeof ChatCanvas>;
  flushSync(() => root.render(<ChatCanvas {...props} />));
  const modelTrigger = main.querySelector<HTMLButtonElement>('[aria-label^="Model and reasoning effort"]')!;
  flushSync(() => modelTrigger.click());
  const permTrigger = document.body.querySelector<HTMLButtonElement>('[aria-label^="Permissions for this thread"]')!;
  assert.ok(permTrigger);
  flushSync(() => permTrigger.click());
  const full = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(b => b.textContent?.startsWith("Full access"));
  assert.ok(full);
  flushSync(() => full.click());
  assert.equal(onUpdateThreadPrefs.mock.callCount(), 0);
  assert.equal(onRequestConfirm.mock.callCount(), 1);
  const confirmation = onRequestConfirm.mock.calls[0].arguments[0];
  assert.match(confirmation.body, /New thread defaults stay unchanged/);
  assert.equal(confirmation.focusCancel, true);
  confirmation.onConfirm();
  assert.deepEqual(onUpdateThreadPrefs.mock.calls[0].arguments, [{ mode: "bypass", expertsOnly: false }]);
});

test("outbox survives reload, swaps atomically, and forgets only the discarded entry", async t => {
  const send = await pendingSend(t);
  const { loadOutbox, loadPersistedDraftTexts } = await import("../src/client/lib/composerDrafts");
  assert.equal(loadOutbox()[0]?.deliveryUnknown, true);
  await send.render(null, "newer");
  send.reject(new Error("Rejected"));
  await t.waitFor(() => assert.match(send.main.textContent!, /Swap drafts/));
  function checkStorage(active: string, other: string) {
    const pending = loadOutbox();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].key, "a:__new__");
    assert.equal(pending[0].text, other);
    assert.equal(pending[0].deliveryUnknown, false);
    assert.deepEqual(pending[0].expectedFiles, [other + ".txt"]);
    assert.deepEqual(pending[0].attachments, []);
    const draft = loadPersistedDraftTexts().get("a:__new__");
    assert.equal(draft?.text, active);
    assert.deepEqual(draft?.expectedFiles, [active + ".txt"]);
  }
  checkStorage("newer", "original");
  send.swap();
  checkStorage("original", "newer");
  await send.render("other", "unrelated");
  checkStorage("original", "newer");
  await send.render(null);
  const { flushSync } = await import("react-dom");
  flushSync(() => send.main.querySelector<HTMLButtonElement>('[aria-label="Discard unsent draft"]')!.click());
  assert.deepEqual(loadOutbox(), []);
  assert.equal(loadPersistedDraftTexts().get("a:__new__")?.text, "original");
});

test("outbox restores several failed drafts without replaying file handles or silently aging drafts out", async t => {
  const { saved } = await mountComposer(t);
  const { loadOutbox, loadPersistedDraftTexts, persistDraftTexts } = await import("../src/client/lib/composerDrafts");
  const drafts = new Map(Array.from({ length: 25 }, (_, i) => ["p:" + i, {text:"draft " + i, attachments:[]}]));
  persistDraftTexts(drafts, "p:0", "draft 0", [
    { key: "p:0", text: "first", attachments: [], expectedFiles: ["/private/name.png?token=secret"] },
    { key: "p:0", text: "second", attachments: [], expectedFiles: ["file.txt"] },
    { key: "b:0", text: "", attachments: [], expectedFiles: ["file.txt"] },
  ]);
  assert.equal(loadPersistedDraftTexts().size, 25);
  assert.doesNotMatch(saved.get("bldy_drafts_v1")!, /private|secret/);
  assert.deepEqual(loadOutbox().map(d => [d.key, d.text, d.expectedFiles]), [
    ["p:0","first",["name.png"]], ["p:0","second",["file.txt"]], ["b:0","",["file.txt"]]
  ]);
  saved.set("bldy_drafts_v1", '{"outbox":[{},null,{"key":"p:t","text":"ok","attachments":[{"url":"fake"}]}]}');
  assert.deepEqual(loadOutbox()[0].attachments, []);
});

test("composer shows only the model and reasoning effort in the trigger", async t => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const provider = {
    ...connected, providerId: "codex", providerName: "Codex / ChatGPT",
    models: [{ value: "astra", name: "GPT-6.3-Astra" }], defaultModel: "astra",
    thoughtLevels: [{ value: "medium", name: "Medium" }], defaultThoughtLevel: "medium",
  };
  const props = {
    project, projects: [project], messages: [], experts: [], pendingPermissions: [],
    thread: null, draftPrefs: { mode: "default", providerId: "codex" },
    providerStatus: provider, providersList: [provider],
  } as unknown as React.ComponentProps<typeof ChatCanvas>;
  flushSync(() => root.render(<ChatCanvas {...props} />));
  const trigger = main.querySelector('[aria-label^="Model and reasoning effort"]')!;
  assert.equal(trigger.textContent, "GPT-6.3-AstraMedium");
});

test("one Talk click replaces the input with a live waveform and Escape restores it", async t => {
  const { root, project, main, ChatCanvas } = await mountComposer(t);
  const { flushSync } = await import("react-dom");
  const { LocalVoiceRecorder } = await import("../src/client/lib/voiceRecorder");
  let audio!: (rms: number, elapsedMs: number) => void;
  const start = t.mock.method(LocalVoiceRecorder.prototype, "start", async (_: unknown, options: { onAudioLevel: typeof audio }) => {
    audio = options.onAudioLevel;
  });
  const cancel = t.mock.method(LocalVoiceRecorder.prototype, "cancel", () => {});
  Object.assign(globalThis, { speechSynthesis: { getVoices: () => [] }, SpeechSynthesisUtterance: class {} });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "speechSynthesis");
    Reflect.deleteProperty(globalThis, "SpeechSynthesisUtterance");
  });
  const props = {
    project, projects: [project], thread: null, messages: [], experts: [], pendingPermissions: [],
    draftPrefs: { mode: "default" }, onUpdateThreadPrefs: t.mock.fn(),
  } as React.ComponentProps<typeof ChatCanvas>;
  flushSync(() => root.render(<ChatCanvas {...props} />));
  const input = main.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message composer"]')!;
  flushSync(() => main.querySelector<HTMLButtonElement>('[aria-label^="Talk hands-free"]')!.click());
  await t.waitFor(() => assert.equal(main.querySelectorAll('.talk-wave[data-live="true"] i').length, 48));
  assert.equal(start.mock.callCount(), 1);
  assert.equal(input.hidden, true);
  audio(0.04, 40);
  const newest = main.querySelector<HTMLElement>(".talk-wave i:last-child")!;
  const loud = newest.style.transform;
  audio(0, 80);
  assert.notEqual(newest.style.transform, loud);
  assert.equal(main.querySelector<HTMLElement>(".talk-wave i:nth-last-child(2)")!.style.transform, loud);
  flushSync(() => window.dispatchEvent(Object.assign(new window.Event("keydown"), { key: "Escape" })));
  await t.waitFor(() => assert.equal(input.hidden, false));
  assert.ok(cancel.mock.callCount() >= 1);
  assert.equal(main.querySelector(".talk-wave"), null);
});
