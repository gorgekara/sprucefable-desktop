// Pair the most recent two measured builds. Run analyze.mjs on the new hour first.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const [dir, html] = process.argv.slice(2);
const baseline = fileURLToPath(new URL("./after/", import.meta.url));
const read = (path, name) => readFileSync(join(path, name), "utf8");
const json = (path, name) => JSON.parse(read(path, name + ".json"));
const plan = json(dir, "plan");
assert.equal(read(baseline, "plan.json"), read(dir, "plan.json"));
assert.equal(plan.length, 1000);
const both = fn => ({ before: fn("before"), after: fn("after") });
const paths = { before: baseline, after: dir };
const meta = both(k => json(paths[k], "meta"));
const summaries = both(k => json(paths[k], "summary"));
assert.deepEqual(meta.before.engines, meta.after.engines);
const sessions = both(k => {
  const info = meta[k];
  assert.equal(info.mode, "hour");
  assert.equal(info.scheduledMs, 3600000);
  assert.ok(info.elapsedMs >= info.scheduledMs);
  assert.ok(Date.parse(info.end) - Date.parse(info.start) >= 3599000);
  assert.equal(info.completed, plan.length);
  const rows = read(paths[k], "observations.jsonl").trim().split("\n").map(s => JSON.parse(s));
  assert.equal(rows.length, plan.length);
  return new Map(rows.map(r => [r.id, r]));
});
const pairs = plan.map(p => {
  const pair = { ...p, ...both(k => sessions[k].get(p.id)) };
  for (const r of [pair.before, pair.after]) {
    assert.equal(r.id, p.id);
    assert.equal(typeof r.review, "boolean");
    assert.ok(Number.isInteger(r.rank) && r.rank >= 0);
  }
  assert.equal(pair.before.due, pair.after.due);
  return pair;
});

const count = (rows, fn) => rows.filter(fn).length;
function command(rows) {
  return {
    n: rows.length,
    ...both(k => ({
      visible: count(rows, p => p[k].rank > 0),
      first: count(rows, p => p[k].rank === 1),
      review: count(rows, p => p[k].rank > 0 && p[k].review),
      direct: count(rows, p => p[k].rank > 0 && !p[k].review),
    })),
    gained: count(rows, p => !p.before.rank && p.after.rank),
    lost: count(rows, p => p.before.rank && !p.after.rank),
    demoted: count(rows, p => p.before.rank > 0 && p.before.rank < p.after.rank),
    promoted: count(rows, p => p.after.rank > 0 && p.before.rank > p.after.rank),
  };
}
function timing(rows, field) {
  const measured = rows.filter(p => [p.before[field], p.after[field]].every(Number.isFinite));
  const distribution = k => {
    const sorted = measured.map(p => p[k][field]).sort((a,b) => a-b);
    const at = q => sorted[Math.ceil(q * sorted.length) - 1] ?? null;
    return { median: at(.5), p95: at(.95), max: at(1) };
  };
  return {
    n: measured.length, ...both(distribution),
    faster: count(measured, p => p.before[field] > p.after[field]),
    tied: count(measured, p => p.before[field] === p.after[field]),
    slower: count(measured, p => p.before[field] < p.after[field]),
  };
}
const by = (rows, f, summarize) => Object.fromEntries(
  Object.entries(Object.groupBy(rows, f)).map(([label, subset]) => [label, summarize(subset)])
);
const routine = pairs.filter(p => !["setup","restore"].includes(p.job));
const long = pairs.filter(p => p.job === "find" && p.size === 1000);
const speed = rows => ({
  startup: timing(rows.filter(p => !p.delay), "readyMs"),
  delayed: timing(rows.filter(p => p.delay), "readyMs"),
});
const search = rows => ({
  count: timing(rows, "matchMs"),
  visible: timing(rows, "foundMs"),
  frameGap: timing(rows, "frameGap"),
});
const keywords = ["fresh", "additional"];
const extra = Object.fromEntries(keywords.map(name => {
  const { builds, comparisons } = json(dir, name);
  for (const k of ["before", "after"]) {
    assert.ok(meta[k].asset.some(a => a.sha256 === builds[k]));
  }
  assert.equal(comparisons.length, 40);
  return [name, comparisons];
}));
const prior = json(baseline, "fresh").comparisons;
assert.deepEqual(extra.fresh.map(({ query, target, before }) => [query, target, before]),
  prior.map(({ query, target, after }) => [query, target, after]));
const changes = {
  times: both(k => ({ start: meta[k].start, end: meta[k].end, elapsedMs: meta[k].elapsedMs })),
  engines: meta.after.engines,
  sessions: pairs.length,
  success: both(k => count(pairs, p => p[k].success)),
  errors: both(k => summaries[k].integrity.length),
  commands: command(pairs),
  exactFirst: both(k => count(pairs, p => p[k].control === 1)),
  expertise: by(pairs, p => p.experience, command),
  audience: by(pairs, p => p.developer ? "developer" : "other", command),
  style: by(pairs, p => p.style, command),
  priorPhrases: command(extra.fresh),
  newPhrases: command(extra.additional),
  ...speed(routine),
  speedByBrowser: by(routine, p => p.engine, speed),
  thread: search(long),
  searchByBrowser: by(long, p => p.engine, search),
  searchByDelay: by(long, p => p.delay, search),
  searchBySize: by(pairs.filter(p => p.job === "find"), p => p.size, search),
  feedback: timing(pairs, "feedbackMs"),
  palette: timing(pairs, "paletteMs"),
  retainedDrafts: both(k => summaries[k].bothSurvivedReload),
  tab: both(k => count(pairs, p => p.job === "draft" && p[k].firstTab === "Skip to composer")),
};
for (const k of ["before", "after"]) {
  for (const metric of ["median", "p95"]) {
    const summary = summaries[k];
    assert.equal(changes.startup[k][metric], summary.ready[0][metric]);
    assert.equal(changes.delayed[k][metric], summary.ready[120][metric]);
    assert.equal(changes.thread.count[k][metric], summary.findBySize[1000].match[metric]);
    assert.equal(changes.thread.visible[k][metric], summary.findBySize[1000].visible[metric]);
  }
}
const queries = Object.values(Object.groupBy(pairs, p => p.query)).map(group => {
  const { query, target, style } = group[0];
  assert.equal(group.length, 5);
  return { query, target, style, set: "hour", ...both(k => {
    const { rank, first, review } = group[0][k];
    assert.ok(group.every(p => p[k].rank === rank && p[k].review === review));
    return { rank, first, review };
  }) };
});
for (const name of keywords) queries.push(...extra[name].map(q => ({...q, set: name})));
assert.equal(new Set(queries.map(q => q.query.toLowerCase())).size, 280);
const csv = pairs.map(p => ({
  id: p.id, browser: p.engine, role: p.role, level: p.experience, delayMs: p.delay,
  workflow: p.job, size: p.size, query: p.query, target: p.target,
  ...Object.fromEntries(["rank","review","success","readyMs","matchMs","foundMs","feedbackMs","paletteMs","frameGap"]
    .flatMap(field => ["before","after"].map(k => [field+"_"+k, p[k][field]]))),
}));
const cell = v => '"' + String(v ?? "").replaceAll('"', '""') + '"';
writeFileSync(join(dir,"paired.csv"), [Object.keys(csv[0]).join(","),
  ...csv.map(row => Object.values(row).map(cell).join(","))].join("\n")+"\n");
writeFileSync(join(dir,"comparison.json"), JSON.stringify(changes,null,2)+"\n");
if (html) {
  const template = readFileSync(new URL("./refinements.template.html", import.meta.url), "utf8");
  const payload = JSON.stringify({ changes, queries }).replaceAll("<", "\\u003c");
  writeFileSync(html, template.replace("/* RESULTS */null", () => payload));
}
console.log("Validated", pairs.length, "pairs and", queries.length, "phrases.");
