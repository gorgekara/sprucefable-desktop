import { chromium, webkit } from "playwright";
import { writeFileSync, appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createHash } from "node:crypto";
import { fixture } from "./fixture.mjs";
import { jobs, makeProfiles } from "./profiles.mjs";
import { journey, describeError } from "./journey.mjs";
const [mode, dir, client] = process.argv.slice(2);
if (!["pilot", "hour"].includes(mode) || !dir || !client)
  throw Error("Specify pilot|hour, fresh output directory and built client");
const pilot = mode === "pilot",
  profiles = makeProfiles();
const plan = pilot
  ? process.env.PROFILE_IDS
    ? process.env.PROFILE_IDS.split(",").map((i) => profiles[+i - 1])
    : jobs.flatMap((job) =>
        ["chromium", "webkit"].map((engine) => profiles.find((p) => p.engine === engine && p.job === job)),
      )
  : profiles;
const out = resolve(dir);
mkdirSync(out);
const write = (name, v) => writeFileSync(out + "/" + name + ".json", JSON.stringify(v, null, 2) + "\n");
const log = (name, v) => appendFileSync(out + "/" + name + ".jsonl", JSON.stringify(v) + "\n");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const asset = readdirSync(client + "/assets")
  .filter((n) => n.endsWith(".js"))
  .map((name) => ({ name, sha256: hash(readFileSync(client + "/assets/" + name)) }));
const study = await fixture(client);
const browsers = { chromium: await chromium.launch(), webkit: await webkit.launch() };
const duration = pilot ? 0 : 3600000;
const meta = {
  mode,
  count: plan.length,
  scheduledMs: duration,
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  engines: Object.fromEntries(Object.entries(browsers).map(([k, v]) => [k, v.version()])),
  asset,
};
write("plan", plan);
const active = new Set();
const started = performance.now(),
  elapsed = () => Math.round(performance.now() - started);
const iso = () => new Date().toISOString();
let completed = 0,
  failed = 0,
  problems = 0,
  peak = 0;
meta.start = iso();
meta.deadline = new Date(Date.now() + duration).toISOString();
write("meta", meta);
const pulse = () => {
  const s = { at: iso(), ms: elapsed(), completed, failed, problems, active: active.size };
  log("progress", s);
  console.log(s);
};
pulse();
const heartbeat = setInterval(pulse, 60000);
async function run(p, due) {
  const r = { id: p.id, at: iso(), offset: elapsed(), due };
  try {
    if (!browsers[p.engine].isConnected())
      browsers[p.engine] = await { chromium, webkit }[p.engine].launch();
    await journey(browsers[p.engine], study.origin, p, r, pilot ? out : null);
  } catch (e) {
    r.driverError = describeError(e);
  }
  r.totalMs = elapsed() - r.offset;
  log("observations", r);
  completed++;
  if (!r.success) failed++;
  if (r.driverError || r.paletteError || r.exceptions?.length) problems++;
  if (pilot) console.log(JSON.stringify(r));
}
try {
  for (const [i, p] of plan.entries()) {
    const due = pilot ? 0 : Math.round((i * (duration - 6000)) / (plan.length - 1));
    if (due > elapsed()) await sleep(due - elapsed());
    while (active.size >= (pilot ? 4 : 3)) await Promise.race(active);
    const promise = run(p, due).finally(() => active.delete(promise));
    active.add(promise);
    peak = Math.max(active.size, peak);
  }
  await Promise.all(active);
  while (elapsed() < duration) await sleep(duration - elapsed());
  clearInterval(heartbeat);
  pulse();
  write("meta", { ...meta, end: iso(), elapsedMs: elapsed(), peak, completed, failed, problems });
} finally {
  clearInterval(heartbeat);
  await Promise.all(Object.values(browsers).map((b) => b.close()));
  study.close();
}
