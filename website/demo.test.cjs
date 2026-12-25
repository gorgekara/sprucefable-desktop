const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { parseHTML } = require("linkedom");

function openDemo(search = "") {
  const read = (name) => readFileSync(__dirname + "/site/" + name, "utf8");
  const { window, document } = parseHTML(read("index.html"));
  runInNewContext(read("demo.js"), { window, document, location: { hash: "", search }, URLSearchParams });
  const find = (selector) => document.querySelector(selector);
  const input = (selector, value) => {
    find(selector).value = value;
    find(selector).dispatchEvent(new window.Event("input"));
  };
  return { find, input, click: (selector) => find(selector).click() };
}

test("article links open the relevant walkthrough and ignore unknown choices", () => {
  const handoff = openDemo("?demo=handoff");
  assert.equal(handoff.find("#sandbox").hidden, false);
  assert.equal(handoff.find("#handoff").hidden, false);
  assert.match(handoff.find("#transfer").textContent, /Antigravity/);
  const trail = openDemo("?demo=trail");
  assert.equal(trail.find("#preview").hidden, false);
  assert.equal(trail.find("#sandbox").hidden, false);
  assert.equal(openDemo("?demo=invalid").find("#sandbox").hidden, true);
});

test("offline search, revision, test output and restore stay in sync", () => {
  const { find, input, click } = openDemo();
  assert.equal(find("#preview").hidden, false);
  input("#query", "pena");
  assert.match(find("#results").textContent, /No matches/);
  click("#follow-up");
  assert.match(find("#results").textContent, /Peña Ridge/);
  click('[data-tool="changes"]');
  assert.match(find("#patch").textContent, /normalize/);
  click('[data-tool="terminal"]');
  click("#rerun");
  assert.match(find("#test-output").textContent, /4 tests passed/);
  click('[data-tool="preview"]');
  click("#follow-up");
  assert.match(find("#results").textContent, /No matches/);
  assert.match(find("#test-output").textContent, /3 tests passed/);
});

test("Markdown edits survive project switches and handoff uses the revised task", () => {
  const { find, input, click } = openDemo();
  click('[data-go="notes"]');
  input("#note-title", "<b>Trip</b>");
  input("#tags", " , ");
  click("#follow-up");
  assert.equal(find("#markdown").textContent, "# <b>Trip</b>\n\n2026-05-17\n\nTake the west path at the fork.");
  assert.equal(find("#markdown b"), null);
  assert.equal(find(".diff b").textContent, "+4");
  click('[data-go="trail"]');
  assert.equal(find("#results").children.length, 3);
  click('[data-go="notes"]');
  assert.match(find("#markdown").textContent, /Trip/);
  click('[data-go="handoff"]');
  assert.match(find("#summary").textContent, /creation date/);
  input("#todo", "Check time zones");
  click("#transfer");
  assert.match(find("#response").textContent, /Check time zones/);
  assert.equal(find("#provider").textContent, "Codex");
});

test("real app screens lead the tour and feature links still open the sandbox", () => {
  const { find, click } = openDemo();
  assert.equal(find('[data-screen="sandbox"]'), null);
  assert.equal(find("#sandbox").hidden, true);
  for (const view of ["workspace", "changes", "experts"]) {
    click('[data-screen="' + view + '"]');
    const src = find("#app-screen").getAttribute("src");
    assert.equal(src, "/assets/app-" + view + ".webp");
    assert.equal(find("#full-screen").getAttribute("href"), src);
    assert.equal(readFileSync(__dirname + "/site" + src).toString("ascii", 8, 12), "WEBP");
  }
  click("#features [data-terminal]");
  assert.equal(find("#sandbox").hidden, false);
  assert.equal(find("#terminal").hidden, false);
  click('[data-screen="workspace"]');
  assert.equal(find("#app-tour").hidden, false);
});

function workspace(width = 1280) {
  const read = name => readFileSync(__dirname + "/site/" + name, "utf8");
  const { document, window } = parseHTML(read("index.html"));
  window.matchMedia = q => ({
    matches: width <= Number(q.match(/\d+/)[0]), addEventListener() {},
  });
  const ctx = require("node:vm").createContext({
    document, window, location: { hash: "" }, setTimeout: () => 1, clearTimeout() {},
  });
  for (const script of ["demo", "nav-demo", "inspector-demo", "analytics-demo", "automations-demo", "workspace"])
    require("node:vm").runInContext(read(script + ".js"), ctx);
  const root = document.getElementById("interactive-app").shadowRoot;
  const find = selector => root.querySelector(selector);
  const dialog = find("dialog");
  dialog.showModal = () => {dialog.open = true};
  dialog.close = () => {dialog.open = false};
  const click = selector => find(selector).click();
  return { document, find, click, dialog, window };
}

test("interactive tour navigates threads, experts, mobile panels and changes", () => {
  const { document, find, click, dialog } = workspace(390);
  assert.equal(find(".nav").hidden, true);
  click('[aria-label="Show sidebar"]');
  click(".nav-thread:nth-child(2)");
  assert.match(find(".question").textContent,/map/);
  assert.equal(find(".nav").hidden,true);
  click(".person");
  assert.match(find(".detail").textContent,/Project Manager/);
  click(".checklist");
  assert.equal(find(".steps").hidden,false);
  document.querySelector('[data-screen="experts"]').click();
  assert.ok(dialog.open);
  click(".member button");
  assert.equal(find(".members").childElementCount,3);
  document.querySelector('[data-screen="changes"]').click();
  assert.equal(find(".inspector").hidden,false);
  assert.match(find(".di-diff").textContent,/map.ts/);
  click('[aria-label="Suggest commit message"]');
  click(".di-save");
  assert.match(find(".di-main").textContent,/Local demo commit/);
  click('[title="Restore sample change"]');
  assert.ok(find(".di-diff"));
});

test("typed messages remain text in an isolated, locally scripted thread", () => {
  const { find, click }=workspace();
  click(".nav-create .nav-command");
  const input=find(".composer textarea");
  input.value="<img src=x> workspace example";
  input.dispatchEvent(new input.ownerDocument.defaultView.Event("input"));
  click('[aria-label="Send demo message"]');
  assert.equal(find(".question img"),null);
  assert.match(find(".reply").textContent,/brief.md/);
  click(".nav-thread:nth-child(2)");
  assert.match(find(".question").textContent,/hikers/);
  click(".nav-thread");
  assert.match(find(".question").textContent,/workspace example/);
});

test("Usage and Automations replace chat in place and preserve the draft", () => {
  const { find, click, dialog } = workspace();
  const draft = find(".composer textarea");
  draft.value = "Keep my draft";
  draft.dispatchEvent(new draft.ownerDocument.defaultView.Event("input"));
  click('.nav [title="Usage & stats"]');
  assert.ok(find(".canvas .analytics"));
  assert.equal(find(".chat").hidden, true);
  assert.equal(find(".inspector").hidden, true);
  assert.equal(find(".nav").hidden, false);
  assert.equal(find(".nav [aria-current=page]").title, "Usage & stats");
  assert.ok(!dialog.open);
  const total = find(".an-total").textContent;
  click('.an-switch [title="30D"]');
  assert.notEqual(find(".an-total").textContent, total);
  click('.nav [title="Automations"]');
  assert.ok(find(".canvas .automations"));
  assert.ok(!dialog.open);
  click('.au-tabs [title="Run History"]');
  click('.au-list [title="Details"]');
  assert.ok(!dialog.open);
  assert.ok(find(".au-output"));
  click('[aria-label="Back to chat"]');
  assert.equal(find(".canvas").hidden, true);
  assert.equal(find(".inspector").hidden, false);
  assert.equal(find(".composer textarea").value, "Keep my draft");
});

test("pickers, find in thread and review use local controls instead of dialogs", () => {
  const { find, click, dialog } = workspace();
  for (const selector of [".nav-picker", '[aria-label="Provider usage"]', ".thread-name", ".tools [title='GPT-5.4']", ".tools [title='Ask permissions']"]) {
    click(selector);
    assert.equal(find(".flyout").hidden,false);
    assert.ok(!dialog.open);
    click(selector);
    assert.equal(find(".flyout").hidden,true);
  }
  click('[aria-label="Find in thread"]');
  const search=find(".find-bar input");
  search.value="Peña";
  search.oninput();
  assert.ok(find(".log .found"));
  assert.ok(!dialog.open);
  click('[aria-label="Close search"]');
  click('.di-nav [title="Changes"]');
  click('.di-main [title="Review"]');
  assert.match(find(".composer textarea").value,/src\/search.ts/);
  assert.ok(!dialog.open);
});

test("switching the landscape keeps the workspace draft and both tour links active", () => {
  const { document, find } = workspace();
  const click = selector => document.querySelector(selector).click();
  const draft = find(".composer textarea");
  draft.value = "Check my map";
  for (const night of [true, false]) {
    click(".sky-switch");
    assert.equal(document.body.classList.contains("night"), night);
    assert.equal(document.querySelector(".sky-switch").getAttribute("aria-pressed"), String(night));
    assert.equal(find(".composer textarea").value, "Check my map");
  }
  for (const selector of ["#faq [data-try]", ".return [data-try]"]) {
    click('[data-screen="changes"]');
    click(selector);
    assert.equal(document.querySelector('[data-screen="workspace"]').getAttribute("aria-pressed"), "true");
  }
});
