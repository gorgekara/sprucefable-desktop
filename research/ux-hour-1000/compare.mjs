import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const [next, dest, preview] = process.argv.slice(2);
const partial = preview === "--preview";
const base = fileURLToPath(new URL("./data/", import.meta.url));
const read = (folder, name) => readFileSync(join(folder, name), "utf8");
const json = (folder, name) => JSON.parse(read(folder, name + ".json"));
const lines = (folder) =>
  read(folder, "observations.jsonl")
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
const count = (a, p) => a.filter(p).length;
const median = (a, key) => {
  const sorted = a
    .map((r) => r[key])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length / 2) - 1] ?? null;
};
const plan = json(next, "plan");
assert.deepEqual(plan, json(base, "plan"));
const original = new Map(lines(base).map((r) => [r.id, r]));
const observed = lines(next).sort((a, b) => a.id - b.id);
const pairs = observed.map((after) => ({ ...plan[after.id - 1], before: original.get(after.id), after }));
const fresh = json(next, "fresh");
const beforeMeta = json(base, "meta"),
  afterMeta = json(next, "meta");
assert.deepEqual(beforeMeta.engines, afterMeta.engines);
for (const [version, meta] of [
  ["before", beforeMeta],
  ["after", afterMeta],
]) {
  assert.ok(meta.asset.some((a) => a.sha256 === fresh.builds[version]));
  if (!partial) {
    assert.equal(meta.completed, 1000);
    assert.ok(meta.elapsedMs >= 3600000);
  }
}
if (!partial) {
  assert.equal(observed.length, 1000);
  assert.equal(new Set(observed.map((r) => r.id)).size, 1000);
  assert.ok(
    pairs.every(
      (p) => p.before.id === p.after.id && p.before.due === p.after.due && p.after.review !== undefined,
    ),
  );
}
const both = (fn) => Object.fromEntries(["before", "after"].map((k) => [k, fn(k)]));
const rate = (a, k) => ({
  n: a.length,
  target: count(a, (p) => p[k].rank > 0),
  first: count(a, (p) => p[k].rank === 1),
  review: count(a, (p) => p[k].review),
  direct: count(a, (p) => p[k].rank > 0 && !p[k].review),
});
const grouping = (a, fn, render) =>
  Object.fromEntries(Object.entries(Object.groupBy(a, fn)).map(([k, items]) => [k, render(items)]));
const find = pairs.filter((p) => p.job === "find" && p.size === 1000);
function time(a, field) {
  return {
    n: a.length,
    ...both((k) =>
      median(
        a.map((p) => p[k]),
        field,
      ),
    ),
    faster: count(a, (p) => p.after[field] < p.before[field]),
  };
}
const searches = (a) => ({
  visible: time(a, "foundMs"),
  counter: time(a, "matchMs"),
  gap: time(a, "frameGap"),
  rendered: time(a, "rendered"),
  closed: time(a, "afterClose"),
  nodes: time(a, "afterNodes"),
});
const changes = {
  count: pairs.length,
  date: afterMeta.start,
  end: afterMeta.end,
  sameSchedule: pairs.every((p) => p.before.due === p.after.due),
  workflows: both((k) => count(pairs, (p) => p[k].success)),
  browserErrors: both((k) =>
    count(pairs, (p) => p[k].exceptions?.length || p[k].driverError || p[k].paletteError || p[k].error),
  ),
  drafts: both((k) =>
    count(
      pairs,
      (p) => p.job === "rejection" && p[k].newAfterReload && p[k].oldAfterReload && p[k].swapAfterReload,
    ),
  ),
  firstTab: both((k) => count(pairs, (p) => p.job === "draft" && p[k].firstTab === "Skip to composer")),
  command: both((k) => rate(pairs, k)),
  reviewFirst: count(pairs, (p) => p.after.review && p.after.rank === 1),
  gained: count(pairs, (p) => p.after.rank > 0 && !p.before.rank),
  lost: count(pairs, (p) => p.before.rank > 0 && !p.after.rank),
  lower: count(pairs, (p) => p.before.rank > 0 && p.after.rank > p.before.rank),
  higher: count(pairs, (p) => p.after.rank > 0 && p.after.rank < p.before.rank),
  byStyle: grouping(
    pairs,
    (p) => p.style,
    (a) => both((k) => rate(a, k)),
  ),
  byGroup: grouping(
    pairs,
    (p) => (p.developer ? "developer" : "other"),
    (a) => both((k) => rate(a, k)),
  ),
  byExperience: grouping(
    pairs,
    (p) => p.experience,
    (a) => both((k) => rate(a, k)),
  ),
  fresh: both((k) => rate(fresh.comparisons, k)),
  routine: grouping(
    pairs.filter((p) => !["setup", "restore"].includes(p.job)),
    (p) => p.delay,
    (a) => time(a, "readyMs"),
  ),
  feedback: time(
    pairs.filter((p) => ["retry", "rejection"].includes(p.job)),
    "feedbackMs",
  ),
  paletteOpen: time(pairs, "paletteMs"),
  long: searches(find),
  byEngine: grouping(find, (p) => p.engine, searches),
  byDelay: grouping(find, (p) => p.delay, searches),
  reducedSmooth: both((k) => count(pairs, (p) => p.job === "find" && p.reduce && p[k].smooth > 0)),
  precision: both((k) => {
    const { directives, evidence } = json(k === "before" ? base : next, "precision");
    return {
      directives: count(directives, (r) => r.pass),
      override: count(directives, (r) => r.kind === "override" && r.pass),
      follow: count(evidence, (r) => r.pass),
      detected: count(evidence, (r) => r.expected && r.actual),
      falsePositive: count(evidence, (r) => !r.expected && r.actual),
    };
  }),
};
const distinct = Object.values(Object.groupBy(pairs, (p) => p.query))
  .map((a) => {
    const { query, target, style, before, after } = a[0];
    assert.ok(
      a.every(
        (p) =>
          p.before.rank === before.rank && p.after.rank === after.rank && p.after.review === after.review,
      ),
    );
    if (!partial) assert.equal(a.length, 5);
    return {
      query,
      target,
      style,
      ...both((k) => ({ rank: a[0][k].rank, first: a[0][k].first, review: !!a[0][k].review })),
    };
  })
  .sort((a, b) => a.target.localeCompare(b.target) || a.query.localeCompare(b.query));
if (!partial) {
  assert.equal(distinct.length, 200);
  writeFileSync(join(next, "comparison.json"), JSON.stringify(changes, null, 2) + "\n");
}
if (dest) {
  const shots = Object.fromEntries(
    ["after", "cost", "hint"].map((name) => [
      name,
      both(
        (k) =>
          "data:image/png;base64," +
          readFileSync(join(k === "before" ? base : next, "recheck", name + ".png")).toString("base64"),
      ),
    ]),
  );
  const html = readFileSync(new URL("./comparison.template.html", import.meta.url), "utf8");
  const payload = {
    changes,
    shots,
    queries: [...distinct, ...fresh.comparisons.map((q) => ({ ...q, style: "extra" }))],
    partial,
  };
  writeFileSync(
    dest,
    html.replace("/* DATA */null", () => JSON.stringify(payload).replaceAll("<", "\\u003c")),
  );
}
console.log(JSON.stringify(changes, null, 2));
