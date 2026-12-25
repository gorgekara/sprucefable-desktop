// Secondary check against the build from immediately before this edit.
// Alternate which client goes first, keeping a given profile and browser fixed.
import { chromium, webkit } from "playwright";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import { fixture } from "./fixture.mjs";
import { journey } from "./journey.mjs";
import { jobs, makeProfiles } from "./profiles.mjs";

const [before, after, dest] = process.argv.slice(2);
const plan = makeProfiles();
const cases = jobs.filter(job => job !== "restore" && job !== "setup").flatMap(job =>
  ["chromium","webkit"].flatMap(engine =>
    plan.filter(p => p.job === job && p.engine === engine && !p.delay).slice(0,4)
  )
);
assert.equal(cases.length, 64);
const clients = {before,after};
const rows = [], builds = {}, servers = {}, browsers = {};
try {
  for (const [version, path] of Object.entries(clients)) {
    const files = readdirSync(join(path,"assets"));
    const entry = files.find(name => /^index-.*\.js$/.test(name));
    builds[version] = createHash("sha256").update(readFileSync(join(path,"assets",entry))).digest("hex");
    servers[version] = await fixture(path);
  }
  for (const engine of [chromium, webkit]) browsers[engine.name()] = await engine.launch();
  for (const [i,p] of cases.entries()) {
    const first = i % 2 ? "after" : "before";
    const row = {id:p.id, engine:p.engine, job:p.job, first};
    for (const k of [first, first === "before" ? "after" : "before"]) {
      const record = {id:p.id};
      await journey(browsers[p.engine], servers[k].origin, p, record, null);
      assert.ok(record.success && record.readyMs && !record.paletteError && !record.exceptions.length,
        JSON.stringify(record));
      row[k] = record.readyMs;
    }
    rows.push(row);
    if (rows.length % 16 === 0) console.log(rows.length,"pairs complete");
  }
} finally {
  await Promise.all(Object.values(browsers).map(b=>b.close()));
  for (const server of Object.values(servers)) server.close();
}
function summarize(group) {
  const result = {n:group.length, faster:group.filter(r=>r.after<r.before).length};
  for (const k of ["before","after"]) {
    const values = group.map(r=>r[k]).sort((a,b)=>a-b);
    result[k] = {median:values[Math.ceil(.5*group.length)-1], p95:values[Math.ceil(.95*group.length)-1]};
  }
  return result;
}
const summary = {all:summarize(rows), ...Object.fromEntries(
  Object.entries(Object.groupBy(rows,r=>r.engine)).map(([engine,group])=>[engine,summarize(group)])
)};
writeFileSync(dest, JSON.stringify({builds,summary,rows}, null, 2)+"\n");
console.log(summary);
