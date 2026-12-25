import React from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { startWorkspace } from "../src/client/lib/workspaceStartup";
import { transcriptSearchDelay } from "../src/client/lib/useTranscriptFind";
import type { Project, Thread } from "../src/shared/types";

const projects = [{ id: "one" }, { id: "two" }] as Project[];
const threads = [{ id: "topic", projectId: "two" }] as Thread[];

test("startup begins the selected thread list before the view requests it and reuses the read", async () => {
  const reads: string[] = [];
  const ready = startWorkspace({
    listProjects: async () => projects,
    listThreads: async (id) => { reads.push(id); return threads; },
  }, "two");
  await Promise.resolve();
  assert.deepEqual(reads, ["two"]);
  const result = await ready;
  assert.equal(result.initial?.id, "two");
  assert.equal(await result.threads, threads);
  assert.equal(reads.length, 1);
});

test("startup never reads a stale saved project or an empty workspace", async () => {
  const reads: string[] = [];
  const listThreads = async (id: string) => { reads.push(id); return []; };
  const fallback = await startWorkspace({ listProjects: async () => projects, listThreads }, "missing");
  assert.equal(fallback.initial?.id, "one");
  const empty = await startWorkspace({ listProjects: async () => [], listThreads }, "two");
  assert.equal(empty.initial, undefined);
  assert.equal(empty.threads, undefined);
  assert.deepEqual(reads, ["one"]);
});

test("failed startup reads remain recoverable even when rendering starts later", async () => {
  const listThreads = async () => { throw new Error("threads offline"); };
  const failed = startWorkspace({
    listProjects: async () => { throw new Error("projects offline"); }, listThreads,
  }, null);
  await new Promise(resolve => setTimeout(resolve, 5));
  await assert.rejects(failed, /projects offline/);
  const retry = await startWorkspace({ listProjects: async () => projects, listThreads }, null);
  await new Promise(resolve => setTimeout(resolve, 5));
  await assert.rejects(retry.threads!, /threads offline/);
  const success = await startWorkspace({ listProjects: async () => projects, listThreads: async () => threads }, "two");
  assert.equal(await success.threads, threads);
});

test("Find sends complete input immediately and coalesces keystrokes", () => {
  assert.equal(transcriptSearchDelay("", "large paste"), 0);
  assert.equal(transcriptSearchDelay("previous", "replacement"), 0);
  assert.equal(transcriptSearchDelay("long", "long"), 0);
  for (const [prev, next] of [["", "a"], ["a", "ab"], ["long", "longer"], ["apple", "appl"]]) {
    assert.ok(transcriptSearchDelay(prev, next) > 0);
  }
});

test("deferred workspace dialogs", async t => {
  const { parseHTML } = await import("linkedom");
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const { deferDialog } = await import("../src/client/components/deferDialog");
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => {
    root.unmount();
    await new Promise<void>(resolve => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  });
  type EditorProps = { open: boolean; onClose: () => void };
  const setup = (load: () => Promise<React.ComponentType<EditorProps>>) => {
    const Dialog = deferDialog(load);
    return (open: boolean) => flushSync(() => root.render(<Dialog open={open} onClose={() => {}} />));
  };

  await t.test("closed editors load only once and receive future close events", async () => {
    let initializations = 0;
    let loads = 0;
    const events: boolean[] = [];
    function Editor({ open }: EditorProps) {
      React.useState(() => ++initializations);
      React.useEffect(() => { events.push(open); }, [open]);
      return open ? <div>Ready</div> : null;
    }
    const render = setup(async () => {
      loads++;
      return Editor;
    });
    render(false);
    assert.equal(loads, 0);
    assert.equal(initializations, 0);
    render(true);
    await t.waitFor(() => assert.deepEqual(events, [true]));
    assert.match(document.body.textContent!, /Ready/);
    render(false);
    render(true);
    assert.equal(loads, 1);
    assert.equal(initializations, 1);
    assert.deepEqual(events, [true, false, true]);
  });

  await t.test("closing during a load prevents a late mount until reopened", async () => {
    let mounts = 0;
    function Editor() {
      React.useState(() => ++mounts);
      return <div>Ready</div>;
    }
    const pending = Promise.withResolvers<typeof Editor>();
    const render = setup(() => pending.promise);
    render(true);
    render(false);
    pending.resolve(Editor);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(mounts, 0);
    assert.doesNotMatch(document.body.textContent!, /Ready/);
    render(true);
    await t.waitFor(() => assert.equal(mounts, 1));
    assert.match(document.body.textContent!, /Ready/);
  });

  await t.test("a failed first load can be retried in place", async () => {
    let attempts = 0;
    const render = setup(async () => {
      if (++attempts === 1) throw new Error("Unavailable");
      return () => <div>Recovered</div>;
    });
    render(true);
    await t.waitFor(() => assert.match(document.body.textContent!, /Couldn’t load/));
    const retry = document.querySelector<HTMLElement>("dialog button")!;
    assert.equal(retry.textContent, "Retry");
    flushSync(() => retry.click());
    await t.waitFor(() => assert.match(document.body.textContent!, /Recovered/));
    assert.equal(attempts, 2);
  });
});
