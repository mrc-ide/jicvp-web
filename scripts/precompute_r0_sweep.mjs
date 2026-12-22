// The R0 sweep behind the story's "how readily the disease spreads" picture: for every setting and disease, the chance
// of a large outbreak within 5 years and the median month it arrives, with routine immunisation maintained and with it
// stopped, at 5 values of R0 evenly spanning the explorer's R0 slider (R0_RANGE in src/summary.js) and at the setting's
// own estimate (the weighted median R0 of its fitted runs, where the explorer's slider starts).
//
// Same scenarios, seed and runs as scripts/precompute.mjs (scripts/lib/precompute_defs.mjs), with every fitted run's R0
// multiplied by value / estimate (the engine's r0Factor); immunity today is each fitted run's own and does not change.
// The estimate's own entry is read from site/precomputed/<ISO>.json, which `npm run precompute` writes first, so it is
// exactly what the national results show. "Large outbreak" and the summaries are the engine's own (summariseRuns: a
// 12-month period with more than 1% of the starting population infected).
// Writes site/precomputed/r0_sweep.json.
//
//   node scripts/precompute_r0_sweep.mjs [--runs 200] [--only PSE,SDN] [--threads 20]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isWorker, serve, runPool } from "./lib/pool.mjs";
import * as eng from "../src/engine.js";
import { R0_RANGE, MONTH } from "../src/summary.js";
import { FastSim } from "../src/fastsim.js";
import { YEARS, SEED, INTRO, scenario } from "./lib/precompute_defs.mjs";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const COVERAGE = { keep: 1, stop: 0 };
const STEPS = 5; // evenly spaced values across the slider range, ends included
const r = (v, sig) => (v == null || !Number.isFinite(v) ? null : +v.toPrecision(sig));

if (isWorker) {
  const model = { wasm: await FastSim.compile(readFileSync(join(root, "build/model.wasm"))) };
  const cache = new Map();
  const load = (iso, dis) => {
    const k = `${iso}_${dis}`;
    if (!cache.has(k)) cache.set(k, { base: read(`stores/prevail/formAssets/${iso.toLowerCase()}__${dis}.json`), inputs: read(`site/inputs/${k}.json`) });
    return cache.get(k);
  };
  serve((t) => {
    const { base, inputs } = load(t.iso, t.disease);
    const runs = eng.runScenario(model, base, inputs, scenario(t.coverage, t.factor), { seed: SEED, from: 0, to: t.runs });
    const S = eng.summariseRuns(runs);
    return { chance: S.p100.at(-1), first: S.first.p100 };
  });
} else {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const N = +opt("--runs", 200);
  const only = opt("--only", null)?.split(",");
  const meta = read("site/meta.json");
  const rows = [], tasks = [];
  for (const c of meta.countries.filter((x) => !only || only.includes(x.iso))) for (const d of meta.diseases) {
    const inputs = read(`site/inputs/${c.iso}_${d.id}.json`);
    const estimate = eng.worldQuantiles(inputs.worlds, (w) => w.R0).med; // as the explorer's r0Estimate
    const [lo, hi] = R0_RANGE[d.id];
    const grid = Array.from({ length: STEPS }, (_, k) => +(lo + ((hi - lo) * k) / (STEPS - 1)).toFixed(2));
    const values = [...grid, r(estimate, 4)].sort((a, b) => a - b);
    const row = { iso: c.iso, disease: d.id, estimate: r(estimate, 4), r0: values, keep: [], stop: [] };
    rows.push(row);
    values.forEach((v, i) => {
      if (v === row.estimate) return; // the national result
      for (const [s, coverage] of Object.entries(COVERAGE)) tasks.push({ row, i, s, iso: c.iso, disease: d.id, coverage, factor: v / estimate, runs: N });
    });
  }
  console.log(`${tasks.length} tasks (${rows.length} settings x diseases, ${STEPS} R0 values each, ${N} runs per scenario)`);
  const t0 = Date.now();
  const results = await runPool(new URL(import.meta.url), tasks.map(({ row, i, ...t }) => t), {
    threads: +opt("--threads", 0) || undefined,
    onProgress: (done, n) => { if (done % 20 === 0 || done === n) process.stdout.write(`\r${done}/${n} tasks, ${((Date.now() - t0) / 1000).toFixed(0)} s`); },
  });
  console.log("");
  const cell = (res) => ({ chance: r(res.chance, 3), month: res.first.share ? r(res.first.med / MONTH, 3) : null });
  tasks.forEach((t, k) => { t.row[t.s][t.i] = cell(results[k]); });
  for (const row of rows) {
    const D = read(`site/precomputed/${row.iso}.json`).diseases[row.disease];
    const i = row.r0.indexOf(row.estimate);
    row.at_estimate = i;
    for (const s of Object.keys(COVERAGE)) row[s][i] = { chance: D.scenarios[s].p100.byYear.at(-1), month: D.scenarios[s].first.p100.share ? r(D.scenarios[s].first.p100.med / MONTH, 3) : null };
    // arrays by R0 value, aligned with r0
    for (const s of Object.keys(COVERAGE)) row[s] = { chance: row[s].map((x) => x.chance), month: row[s].map((x) => x.month) };
  }
  writeFileSync(join(root, "site/precomputed/r0_sweep.json"), JSON.stringify({
    years: YEARS, runs: N, introduced: INTRO, seed: SEED, r0_range: R0_RANGE,
    rows: rows.map(({ iso, disease, estimate, at_estimate, r0, keep, stop }) => ({ iso, disease, estimate, at_estimate, r0, keep, stop })),
  }) + "\n");
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
