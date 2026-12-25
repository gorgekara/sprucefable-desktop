import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ProjectThreads } from "../src/client/components/ProjectThreads";
import { api } from "../src/client/lib/api";
import type { Project, Thread } from "../src/shared/types";

test("grouped sidebar retains both projects during rapid switches on older servers", async (t) => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const projects = ["a", "b"].map(id => ({ id, name: id, kind: "web" } as Project));
  const rows = (projectId: string) => [
    { id: projectId + "-1", title: projectId + " thread", projectId } as Thread,
  ];
  t.mock.method(api, "listSidebarThreads", async () => { throw new Error("API route not found."); });
  t.mock.method(api, "listThreads", async (id: string) => rows(id));
  function render(active: string) {
    flushSync(() => root.render(createElement(ProjectThreads, {
      editProject: () => {},
      projects, active, threads: rows(active), query: "", revision: 0,
      renderActive: (thread: Thread) => createElement("div", { key: thread.id }, thread.title),
      select: () => {},
    })));
  }
  render("a");
  await t.waitFor(() => assert.equal(main.querySelectorAll('[role="listitem"]').length, 1));
  for (const id of ["b", "a", "b"]) {
    render(id);
    assert.deepEqual(Array.from(main.querySelectorAll('[role="list"]'), el => el.textContent),
      ["a thread", "b thread"]);
  }
});

test("pins appear once above every project, remain searchable and return on unpin", async (t) => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const projects = ["a", "b"].map(id => ({ id, name: id, kind: "web" } as Project));
  const remote = { id: "2", projectId: "b", title: "Remote", pinned: true, createdAt: "1", updatedAt: "1" };
  t.mock.method(api, "listSidebarThreads", async () => [remote]);
  const select = t.mock.fn();
  function render(pinned: boolean, query = "") {
    flushSync(() => root.render(createElement(ProjectThreads, {
      editProject: () => {},
      projects, active: "a", query, revision: 0, select,
      threads: [{ id: "1", projectId: "a", title: "Local", createdAt: "2", updatedAt: "2", pinned } as Thread],
      renderActive: (thread: Thread) => createElement("div", { key: thread.id }, thread.title),
    })));
  }
  const lists = () => Array.from(main.querySelectorAll('[role="list"]'), el => el.textContent);
  render(true);
  await t.waitFor(() => assert.deepEqual(lists(), ["LocalRemote", "", ""]));
  main.querySelector<HTMLButtonElement>('[aria-label="Pinned threads"] button')!.click();
  assert.deepEqual(select.mock.calls[0].arguments, ["b", "2"]);
  render(false);
  assert.deepEqual(lists(), ["Remote", "Local", ""]);
  render(false, "remote");
  assert.deepEqual(lists(), ["Remote"]);
  assert.doesNotMatch(main.textContent!, /No matching/);
  render(false, "local");
  assert.equal(main.querySelector('[aria-label="Pinned threads"]'), null);
});

test("project and thread sorts are independent and keep pins above the groups", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const projects = ["Zulu", "Alpha"].map((name, i) => ({ id: name, name, createdAt: String(i) } as Project));
  const rows = (projectId: string) => ["Beta", "Alpha", "Pin"].map((name, i) => ({
    id: projectId + i, projectId, title: name, createdAt: String(i),
    updatedAt: String(3-i), pinned: i === 2, hasUnread: i === 1,
  } as Thread));
  t.mock.method(api, "listSidebarThreads", async () => rows("Alpha"));
  function render(order: import("../src/client/components/SidebarSort").SidebarOrder) {
    flushSync(() => root.render(createElement(ProjectThreads, {
      editProject: () => {},
      projects, active: "Zulu", threads: rows("Zulu"), query: "", revision: 0, order,
      renderActive: (row: Thread) => createElement("div", { key: row.id }, row.title),
      select: () => {},
    })));
  }
  const lists = () => Array.from(main.querySelectorAll('[role="list"]'), el =>
    [el.getAttribute("aria-label"), el.textContent]);
  render({ projects: "az", threads: "oldest" });
  await t.waitFor(() => assert.deepEqual(lists(), [
    ["Pinned threads", "PinPin"], ["Alpha threads", "BetaAlpha"], ["Zulu threads", "BetaAlpha"],
  ]));
  for (const threads of ["newest", "az", "unread"] as const) {
    render({ projects: "za", threads });
    assert.deepEqual(lists(), [
      ["Pinned threads", "PinPin"], ["Zulu threads", "AlphaBeta"], ["Alpha threads", "AlphaBeta"],
    ]);
  }
  assert.equal(projects[0].name, "Zulu");
});

test("latest thread update ranks projects by activity including pins and keeps empty projects last", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const projects = ["Empty", "Local", "Remote"].map(name => ({ id: name, name } as Project));
  const row = (projectId: string, date: string, pinned = false) => ({
    id: projectId + date, projectId, title: pinned ? "Pin" : "Task",
    createdAt: "1", updatedAt: date, pinned,
  } as Thread);
  t.mock.method(api, "listSidebarThreads", async () => [
    row("Remote", "1"), row("Remote", "4", true), row("Local", "9"),
  ]);
  function render(date: string, query = "") {
    flushSync(() => root.render(createElement(ProjectThreads, {
      editProject: () => {},
      projects, active: "Local", query, revision: 0, order: { projects: "activity", threads: "oldest" },
      threads: [row("Local", date), { ...row("Local", "7"), archivedAt: "8" },
        { ...row("Local", "6"), isSubagent: true }],
      renderActive: (r: Thread) => createElement("div", { key: r.id }, r.title),
      select: () => {},
    })));
  }
  const labels = () => Array.from(main.querySelectorAll('[role="list"]'), el => el.getAttribute("aria-label"));
  render("3");
  await t.waitFor(() => assert.deepEqual(labels(), ["Pinned threads", "Remote threads", "Local threads", "Empty threads"]));
  render("3", "task");
  assert.deepEqual(labels(), ["Remote threads", "Local threads"]);
  render("5");
  assert.deepEqual(labels(), ["Pinned threads", "Local threads", "Remote threads", "Empty threads"]);
});

test("project previews expand independently and search includes hidden threads", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const projects = ["a", "b", "c"].map(id => ({ id, name: id } as Project));
  const rows = (projectId: string, length: number) => Array.from({ length }, (_, i) => ({
    id: projectId + i, projectId, title: "Task" + i, updatedAt: String(i), createdAt: String(length - i),
  } as Thread));
  t.mock.method(api, "listSidebarThreads", async () => [...rows("b", 4), ...rows("c", 3)]);
  function render(query = "") {
    flushSync(() => root.render(createElement(ProjectThreads, {
      editProject: () => {},
      projects, active: "a", threads: rows("a", 5), query, revision: 0, select: () => {},
      renderActive: (row: Thread) => createElement("div", { key: row.id }, row.title),
    })));
  }
  const list = (id: string) => main.querySelector('[aria-label="' + id + ' threads"]')?.textContent;
  const toggle = (id: string) => main.querySelector<HTMLButtonElement>('section[aria-label="' + id + '"] button[aria-expanded]');
  render();
  await t.waitFor(() => assert.equal(list("b"), "Task3Task2Task1"));
  assert.equal(list("a"), "Task4Task3Task2");
  assert.equal(toggle("a")?.textContent, "Show more (2)");
  assert.equal(toggle("c"), null);
  flushSync(() => toggle("a")!.click());
  assert.equal(list("a"), "Task4Task3Task2Task1Task0");
  assert.equal(toggle("a")?.getAttribute("aria-expanded"), "true");
  assert.equal(list("b"), "Task3Task2Task1");
  render("task");
  assert.equal(list("b"), "Task3Task2Task1Task0");
  assert.equal(toggle("b"), null);
  render();
  assert.equal(toggle("a")?.textContent, "Show less");
  flushSync(() => toggle("a")!.click());
  assert.equal(list("a"), "Task4Task3Task2");
});

test("legacy sidebar shows healthy projects during partial failure and recovers on retry", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const projects = ["local", "healthy", "offline"].map(id => ({ id, name: id } as Project));
  let offline = true;
  t.mock.method(api, "listSidebarThreads", async () => { throw new Error("API route not found."); });
  t.mock.method(api, "listThreads", async (projectId: string) => {
    if (offline && projectId === "offline") throw new Error("Unavailable");
    return ["One", "Two"].map(title => ({ id: projectId + title, projectId, title } as Thread));
  });
  function render(revision: number) {
    flushSync(() => root.render(createElement(ProjectThreads, {
      editProject: () => {},
      projects, active: "local", threads: [], query: "", revision, select: () => {},
      renderActive: () => null,
    })));
  }
  render(0);
  const retry = () => Array.from(main.querySelectorAll("button")).find(b => b.textContent?.includes("Retry"));
  await t.waitFor(() => assert.ok(retry()));
  const list = (id: string) => main.querySelector('[aria-label="' + id + ' threads"]')?.textContent;
  assert.equal(list("healthy"), "OneTwo");
  assert.equal(list("offline"), "");
  assert.doesNotMatch(main.querySelector('[aria-label="offline"]')!.textContent!, /0/);
  offline = false;
  flushSync(() => retry()!.click());
  await t.waitFor(() => assert.equal(list("offline"), "OneTwo"));
  assert.equal(list("healthy"), "OneTwo");
  assert.equal(retry(), undefined);
  offline = true;
  render(1);
  await t.waitFor(() => assert.ok(retry()));
  assert.equal(list("offline"), "OneTwo", "retain previously loaded rows during an outage");
  assert.equal(list("healthy"), "OneTwo");
});

test("flat view sorts across projects, keeps pins separate and opens the owning project", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const projects = ["Local", "Remote"].map(id => ({ id, name: id } as Project));
  const row = (projectId: string, id: string, pinned = false) =>
    ({ id, projectId, title: id, updatedAt: id, createdAt: id, pinned } as Thread);
  t.mock.method(api, "listSidebarThreads", async () => [row("Remote", "3"), row("Remote", "0", true)]);
  const select = t.mock.fn();
  function render(query = "", flat = true) {
    flushSync(() => root.render(createElement(ProjectThreads, {
      editProject: () => {},
      projects, active: "Local", query, revision: 0, select,
      order: { projects: "activity", threads: "updated", flat },
      threads: ["1", "2", "4", "5"].map(id => row("Local", id)),
      renderActive: (r: Thread) => createElement("div", { key: r.id }, r.title),
    })));
  }
  render();
  await t.waitFor(() => assert.equal(main.querySelector('[aria-label="All threads"]')?.textContent, "54321"));
  assert.equal(main.textContent, "054321");
  main.querySelector<HTMLButtonElement>('[aria-label="All threads"] button')!.click();
  assert.deepEqual(select.mock.calls[0].arguments, ["Remote", "3"]);
  render("remote");
  assert.equal(main.textContent, "03");
  render("", false);
  assert.equal(main.querySelector('[aria-label="Local threads"]')?.textContent, "542");
});

test("right-click and the pencil edit the targeted project without switching threads", t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const main = window.document.querySelector("main")!;
  const root = createRoot(main);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const projects = ["First", "Second"].map(id => ({ id, name: id } as Project));
  const editProject = t.mock.fn();
  const select = t.mock.fn();
  flushSync(() => root.render(createElement(ProjectThreads, {
    projects, active: "First", threads: [], query: "", revision: 0,
    editProject, select, renderActive: () => null,
  })));
  const event = new window.Event("contextmenu", { bubbles: true, cancelable: true });
  main.querySelector('[aria-label="Second"] .project-tree-label .truncate')!.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  assert.equal(editProject.mock.calls[0].arguments[0], projects[1]);
  main.querySelector<HTMLButtonElement>('[aria-label="Edit project settings for First"]')!.click();
  assert.equal(editProject.mock.calls[1].arguments[0], projects[0]);
  assert.equal(select.mock.callCount(), 0);
  main.querySelector<HTMLButtonElement>('[aria-label="New thread in Second"]')!.click();
  assert.deepEqual(select.mock.calls[0].arguments, ["Second", null]);
  assert.equal(editProject.mock.callCount(), 2);
});
