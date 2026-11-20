// Precompute the country briefs, the story and the overview with the same engine and the same Skadi-built model the
// page runs live (src/engine.js, build/model.opt.json), in parallel over all cores.
//
// For every country x disease, at the disease's default R0, over 5 years:
//   * three stochastic scenarios with 10 infections introduced on day 0, N runs each on common random numbers:
//       keep  routine immunisation maintained at pre-crisis levels
//       half  routine immunisation at half the pre-crisis level
//       stop  routine immunisation stopped
//   * the same three without any introduction, deterministic (dust2's deterministic mode): how immunity changes
//     when nothing else happens
// Writes site/precomputed/<ISO>.json (briefs, story) and site/precomputed/overview.json (all settings).
//
//   node scripts/precompute.mjs [--runs 100] [--only PSE,SDN]
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import * as eng from "../src/engine.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const YEARS = 5;
const DAYS = 365 * YEARS;
const SEED = 20251120;
const SCENARIOS = { keep: 1, half: 0.5, stop: 0 };
const INTRO = [{ day: 0, n: 10 }];

if (!isMainThread) {
  const gen = eng.loadGenerator(read("build/model.opt.json"));
  const cache = new Map();
  const load = (iso, dis) => {
    const k = `${iso}_${dis}`;
    if (!cache.has(k)) {
      cache.set(k, { base: read(`stores/prevail/formAssets/${iso.toLowerCase()}__${dis}.json`), inputs: read(`site/inputs/${k}.json`) });
    }
    return cache.get(k);
  };
  parentPort.on("message", (t) => {
    const { base, inputs } = load(t.iso, t.disease);
    const sc = { R0: t.R0, days: DAYS, coverage: [t.coverage], seeds: t.deterministic ? [] : INTRO };
    const runs = eng.runScenario(gen, base, inputs, sc, { seed: SEED, from: t.from, to: t.to, deterministic: t.deterministic });
    parentPort.postMessage({ id: t.id, runs });
  });
} else {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const N = +opt("--runs", 100);
  const meta = read("site/meta.json");
  const only = opt("--only", null)?.split(",");
  const countries = meta.countries.filter((c) => !only || only.includes(c.iso));
  const CHUNK = 10;

  // tasks: per country x disease x scenario, chunks of runs; plus one deterministic run each
  const tasks = [];
  for (const c of countries) {
    for (const d of meta.diseases) {
      for (const [s, coverage] of Object.entries(SCENARIOS)) {
        for (let from = 0; from < N; from += CHUNK) {
          tasks.push({ iso: c.iso, disease: d.id, R0: d.R0_default, scenario: s, coverage, from, to: Math.min(N, from + CHUNK) });
        }
        tasks.push({ iso: c.iso, disease: d.id, R0: d.R0_default, scenario: s, coverage, from: 0, to: 1, deterministic: true });
      }
    }
  }
  tasks.forEach((t, i) => (t.id = i));
  const nW = Math.max(1, Math.min(availableParallelism() - 2, tasks.length));
  console.log(`${tasks.length} tasks (${countries.length} countries, ${N} runs per scenario) on ${nW} threads`);
  const results = new Map();
  const t0 = Date.now();
  await new Promise((resolve, reject) => {
    let next = 0, done = 0;
    const workers = Array.from({ length: nW }, () => new Worker(new URL(import.meta.url)));
    const feed = (w) => {
      if (next < tasks.length) w.postMessage(tasks[next++]);
    };
    for (const w of workers) {
      w.on("message", (m) => {
        results.set(m.id, m.runs);
        done++;
        if (done % 50 === 0 || done === tasks.length) {
          process.stdout.write(`\r${done}/${tasks.length} tasks, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
        }
        if (done === tasks.length) { workers.forEach((x) => x.terminate()); resolve(); } else feed(w);
      });
      w.on("error", reject);
      feed(w);
    }
  });
  console.log("");

  // ------------------------------------------------------------------ assemble
  const r = (v, sig = 4) => (v == null || !Number.isFinite(v) ? null : +v.toPrecision(sig));
  const rq = (q) => (q ? { lo: r(q.lo), med: r(q.med), hi: r(q.hi) } : null);
  const every = (arr, k) => Array.from(arr).filter((_, i) => i % k === 0).map((v) => r(v));
  const runsFor = (iso, dis, s, det) =>
    tasks.filter((t) => t.iso === iso && t.disease === dis && t.scenario === s && !!t.deterministic === !!det)
      .sort((a, b) => a.from - b.from).flatMap((t) => results.get(t.id));

  const overview = [];
  mkdirSync(join(root, "site/precomputed"), { recursive: true });
  for (const c of countries) {
    const out = { iso: c.iso, name: c.name, years: YEARS, runs: N, introduced: INTRO, seed: SEED, diseases: {} };
    for (const d of meta.diseases) {
      const base = read(`stores/prevail/formAssets/${c.iso.toLowerCase()}__${d.id}.json`);
      const inputs = read(`site/inputs/${c.iso}_${d.id}.json`);
      const pop = eng.startPopulation(inputs, d.R0_default);
      const prof = eng.immunityProfile(base, inputs, d.R0_default);
      const D = { R0: d.R0_default, population: pop, effSusc: r(prof.effSusc), threshold: r(prof.threshold),
        profile: prof.rows.map((x) => ({ s_unvacc: x.s_unvacc, s_vacc: x.s_vacc, r_unvacc: x.r_unvacc, r_vacc: x.r_vacc, eff_susc: r(x.eff_susc) })),
        scenarios: {}, contrasts: {}, nointro: {} };
      const allRuns = {};
      for (const s of Object.keys(SCENARIOS)) {
        const runs = runsFor(c.iso, d.id, s, false);
        allRuns[s] = runs;
        const S = eng.summariseRuns(runs, pop);
        const u5 = eng.quantiles(runs.map((x) => x.byAge[0]));
        const yearly = Array.from({ length: YEARS }, (_, y) => rq(eng.quantiles(runs.map((x) => x.byYear[y]))));
        D.scenarios[s] = {
          inc: { lo: S.inc.lo.map((v) => r(v, 3)), med: S.inc.med.map((v) => r(v, 3)), hi: S.inc.hi.map((v) => r(v, 3)) },
          reff: every(S.reff.med, 4), susc: every(S.susc.med, 4), vacc: every(S.vacc.med, 4),
          total: rq(S.total), per100k: rq(S.totalPer100k), under5: rq(u5), peak: rq(S.peak), yearly,
          byAge: S.byAge.map((q) => r(q.med)),
          first100: S.first100.share ? { share: r(S.first100.share), med: r(S.first100.med), lo: r(S.first100.lo), hi: r(S.first100.hi) } : { share: 0 },
          p100: r(S.p100.at(-1)),
        };
        const det = runsFor(c.iso, d.id, s, true)[0];
        D.nointro[s] = { reff: every(det.reff, 4), susc: every(det.susc, 4), vacc: every(det.vacc, 4) };
      }
      const pair = (a, b, f) => {
        const v = allRuns[a].map((x, i) => f(x) - f(allRuns[b][i]));
        return rq(eng.quantiles(v));
      };
      for (const [a, b] of [["stop", "keep"], ["half", "keep"], ["stop", "half"]]) {
        D.contrasts[`${a}_vs_${b}`] = {
          total: pair(a, b, (x) => x.total),
          under5: pair(a, b, (x) => x.byAge[0]),
          yearly: Array.from({ length: YEARS }, (_, y) => pair(a, b, (x) => x.byYear[y])),
        };
      }
      out.diseases[d.id] = D;
      const ex = D.contrasts.stop_vs_keep.total;
      overview.push({
        iso: c.iso, name: c.name, disease: d.id, R0: d.R0_default, population: pop,
        effSusc: D.effSusc, threshold: D.threshold, reffNow: D.nointro.keep.reff[0],
        reff5yKeep: D.nointro.keep.reff.at(-1), reff5yStop: D.nointro.stop.reff.at(-1),
        totalKeep: D.scenarios.keep.total, totalStop: D.scenarios.stop.total,
        extraStop: ex, extraStopPer100k: rq({ lo: (1e5 * ex.lo) / pop, med: (1e5 * ex.med) / pop, hi: (1e5 * ex.hi) / pop }),
        extraStopU5: D.contrasts.stop_vs_keep.under5,
        under5Keep: D.scenarios.keep.under5, under5Stop: D.scenarios.stop.under5,
      });
    }
    writeFileSync(join(root, `site/precomputed/${c.iso}.json`), JSON.stringify(out, null, 1));
  }
  if (!only) {
    writeFileSync(join(root, "site/precomputed/overview.json"), JSON.stringify({
      years: YEARS, runs: N, introduced: INTRO, seed: SEED, generated: new Date().toISOString().slice(0, 10), rows: overview,
    }, null, 1));
  }
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
