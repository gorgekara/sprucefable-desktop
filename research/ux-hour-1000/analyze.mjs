import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { makeProfiles, jobs } from "./profiles.mjs";
const [dir, ...options] = process.argv.slice(2);
const partial = options.includes("--partial");
const read = (file) => readFileSync(join(dir, file), "utf8").trim();
const lines = (file) =>
  read(file)
    .split("\n")
    .map((s) => JSON.parse(s));
const meta = JSON.parse(read("meta.json")),
  progress = lines("progress.jsonl");
const profiles = makeProfiles();
if (existsSync(join(dir, "plan.json"))) assert.deepEqual(profiles, JSON.parse(read("plan.json")));
const observed = lines("observations.jsonl").sort((a, b) => a.id - b.id);
const rows = observed.map((r) => ({ ...profiles[r.id - 1], ...r }));
const count = (v, p) => v.filter(p).length;
const group = (arr, fn, callback) =>
  Object.fromEntries(Object.entries(Object.groupBy(arr, fn)).map(([k, v]) => [k, callback(v)]));
const pick = (arr, field, frac) => {
  const values = arr
    .map((r) => r[field])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  return values[Math.ceil(frac * values.length) - 1] ?? null;
};
const times = (arr, field) => ({
  n: count(arr, (r) => Number.isFinite(r[field])),
  median: pick(arr, field, 0.5),
  p95: pick(arr, field, 0.95),
  max: pick(arr, field, 1),
});
const task = (job) => rows.filter((r) => r.job === job);
const integrity = rows.filter((r) => r.driverError || r.paletteError || r.exceptions?.length || r.error);
if (!partial) {
  assert.equal(meta.mode, "hour");
  assert.equal(meta.completed, 1000);
  assert.equal(meta.count, 1000);
  assert.ok(meta.elapsedMs >= 3600000);
  assert.ok(Date.parse(meta.end) - Date.parse(meta.start) >= 3599000);
  assert.equal(progress.at(-1).completed, 1000);
  assert.equal(progress.at(-1).active, 0);
  assert.equal(rows.length, 1000);
  assert.equal(
    count(rows, (r) => r.developer),
    700,
  );
  assert.equal(
    count(rows, (r) => r.engine === "webkit"),
    500,
  );
  assert.equal(
    count(rows, (r) => r.reduce),
    250,
  );
  assert.equal(new Set(rows.map((r) => r.query)).size, 200);
  assert.ok(Object.values(Object.groupBy(rows, (r) => r.query)).every((g) => g.length === 5));
  assert.equal(new Set(rows.map((r) => r.role)).size, 20);
  assert.equal(new Set(rows.map((r) => r.experience)).size, 5);
  for (const job of jobs) {
    const samples = task(job);
    assert.equal(samples.length, 100);
    assert.equal(
      count(samples, (r) => r.developer),
      70,
    );
    assert.equal(
      count(samples, (r) => r.engine === "chromium"),
      50,
    );
  }
  rows.forEach((r, i) => {
    assert.equal(i + 1, r.id);
    assert.equal(r.due, Math.round((i * 3594000) / 999));
    assert.ok(r.offset >= r.due - 2 && r.offset + r.totalMs <= meta.elapsedMs + 1);
  });
  assert.equal(new Set(rows.map((r) => Math.floor(r.offset / 60000))).size, 60);
}
function palette(arr) {
  return {
    n: arr.length,
    measured: count(arr, (r) => r.rank != null),
    first: count(arr, (r) => r.rank === 1),
    top5: count(arr, (r) => r.rank > 0 && r.rank <= 5),
    any: count(arr, (r) => r.rank > 0),
    empty: count(arr, (r) => r.hits === 0),
    other: count(arr, (r) => !r.rank && r.hits > 0),
    retry: count(arr, (r) => r.secondRank > 0),
    exact: count(arr, (r) => r.control === 1),
  };
}
const ready = rows.filter((r) => r.job !== "setup" && r.job !== "restore" && r.readyMs > 0);
const long = task("find").filter((r) => r.size === 1000);
const finding = (a) => ({
  n: a.length,
  match: times(a, "matchMs"),
  visible: times(a, "foundMs"),
  frameGap: times(a, "frameGap"),
  nodesAtOpen: times(a, "initialNodes"),
  nodesAfterClose: times(a, "afterNodes"),
  rowsRetained: count(a, (r) => r.afterClose === r.size),
  smooth: count(a, (r) => r.smooth > 0),
});
const report = {
  n: rows.length,
  engines: meta.engines,
  start: meta.start,
  end: meta.end,
  elapsedMs: meta.elapsedMs,
  heartbeats: progress.length,
  integrity: integrity.map((r) => ({
    id: r.id,
    job: r.job,
    error: r.error,
    driver: r.driverError,
    palette: r.paletteError,
    exceptions: r.exceptions,
  })),
  withinSession: count(rows, (r) => r.success),
  failures: rows.filter((r) => !r.success).map((r) => r.id),
  workflows: group(
    rows,
    (r) => r.job,
    (a) => ({
      n: a.length,
      pass: count(a, (r) => r.success),
      frameGap: times(a, "frameGap"),
      action: times(a, "actionMs"),
    }),
  ),
  ready: group(
    ready,
    (r) => r.delay,
    (a) => times(a, "readyMs"),
  ),
  readyBySize: group(
    ready.filter((r) => !r.delay),
    (r) => r.size,
    (a) => times(a, "readyMs"),
  ),
  paged: count(rows, (r) => r.initialRows === Math.min(60, r.size)),
  scrollShift: times(task("history"), "shift"),
  setup: {
    focus: count(task("setup"), (r) => r.focusContained),
    choices: count(task("setup"), (r) => r.visibleModes === 4),
    reduced: count(task("setup"), (r) => r.reduce && r.animation === "none"),
    motion: count(task("setup"), (r) => !r.reduce && r.animation !== "none"),
    time: times(task("setup"), "setupMs"),
  },
  retryBeforeOptional: count(task("restore"), (r) => r.pendingAtReady > 0 && r.success),
  retryTime: times(task("restore"), "retryMs"),
  ordinaryDraft: count(task("draft"), (r) => r.draftRestored),
  firstTab: group(
    task("draft"),
    (r) => r.engine,
    (a) =>
      group(
        a,
        (r) => r.firstTab,
        (v) => v.length,
      ),
  ),
  duplicateCheck: count(task("retry"), (r) => r.identical && r.copies === 1 && r.posts === 2),
  feedback: times(rows, "feedbackMs"),
  survivedRejection: count(task("rejection"), (r) => r.success),
  bothSurvivedReload: count(task("rejection"), (r) => r.oldAfterReload && r.newAfterReload),
  onlyActiveSurvived: count(
    task("rejection"),
    (r) => r.newAfterReload && r.oldAfterReload === false && !r.swapAfterReload,
  ),
  missingAttachment: count(task("attachment"), (r) => r.blocked && r.warningVisible),
  followup: count(task("followup"), (r) => r.keptDraft && r.includesOpenIssue && r.posts === 0),
  findBySize: group(task("find"), (r) => r.size, finding),
  longByEngine: group(long, (r) => r.engine, finding),
  reducedSearch: finding(task("find").filter((r) => r.reduce)),
  searchWithShortcut: count(task("find"), (r) => r.shortcut && r.success),
  palette: palette(rows),
  paletteOpen: times(rows, "paletteMs"),
  focusBack: count(rows, (r) => r.focusBack),
  byStyle: group(rows, (r) => r.style, palette),
  byJobType: group(rows, (r) => (r.developer ? "developers" : "other"), palette),
  byLevel: group(rows, (r) => r.experience, palette),
  byGoal: group(rows, (r) => r.target, palette),
  mixedRank: Object.entries(Object.groupBy(rows, (r) => r.query))
    .filter(([, v]) => new Set(v.map((r) => r.rank)).size > 1)
    .map(([q]) => q),
};
const queries = Object.entries(Object.groupBy(rows, (r) => r.query))
  .map(([q, a]) => {
    const x = a[0];
    return {
      query: q,
      target: x.target,
      style: x.style,
      rank: x.rank,
      first: x.first,
      hits: x.hits,
      n: a.length,
      ...(new Set(a.map((r) => r.rank)).size > 1 ? { rank: "varies" } : {}),
    };
  })
  .sort((a, b) => a.target.localeCompare(b.target) || a.query.localeCompare(b.query));
if (!partial) {
  writeFileSync(join(dir, "summary.json"), JSON.stringify(report, null, 2) + "\n");
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const escape = (s) => '"' + String(s ?? "").replaceAll('"', '""') + '"';
  writeFileSync(
    join(dir, "sessions.csv"),
    [fields.join(","), ...rows.map((r) => fields.map((k) => escape(r[k])).join(","))].join("\n") + "\n",
  );
}
if (partial || options.includes("--print")) console.log(JSON.stringify(report, null, 2));
else
  console.log(
    "Verified run",
    meta.elapsedMs,
    "ms",
    rows.length,
    "sessions",
    report.integrity.length,
    "instrumentation or page errors",
    report.failures.length,
    "workflow failures",
  );
if (options.includes("--html")) {
  const html = readFileSync(new URL("./explorer.template.html", import.meta.url), "utf8");
  const dest = options[options.indexOf("--html") + 1];
  const images = ["before", "after"].map(
    (name) =>
      "data:image/png;base64," + readFileSync(join(dir, "recheck", name + ".png")).toString("base64"),
  );
  const movements = JSON.parse(read("motion.json")).data;
  const motion = group(
    movements,
    (r) => r.engine,
    (v) =>
      group(
        v,
        (r) => (r.instant ? "instant" : "smooth"),
        (a) => times(a, "found"),
      ),
  );
  const corrections = JSON.parse(read("recheck/diagnostics.json")).corrections;
  const extra = JSON.parse(read("precision.json"));
  const overrides = extra.directives.filter((d) => d.kind === "override");
  const diagnostics = {
    motion,
    hints: count(corrections, (r) => r.correctedRank),
    overrides: count(overrides, (r) => !r.pass),
    overrideTotal: overrides.length,
  };
  const payload = { report, diagnostics, images, queries, partial };
  writeFileSync(
    dest,
    html.replace("/* STUDY_DATA */null", () => JSON.stringify(payload).replaceAll("<", "\\u003c")),
  );
}
