// Precompute the national results behind the story, the country briefs and the explorer's first view, with the same
// engine and model the page runs live (src/engine.js, build/model.wasm).
//
// For every country x disease, over 5 years, with 10 infections introduced at the start of each year on top of
// whatever is circulating today:
//   keep  routine immunisation maintained at the latest reported coverage
//   half  routine immunisation at half that coverage
//   stop  routine immunisation stopped
// N runs each. Run r draws the same world (one posterior draw of the serosurvey calibration: its own R0, its own
// fitted parameters and its own starting immunity) and the same random stream in every scenario, so differences
// between scenarios are paired.
// Writes site/precomputed/<ISO>.json and site/precomputed/overview.json.
//
//   node scripts/precompute.mjs [--runs 200] [--only PSE,SDN] [--threads 20]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { isWorker, serve, runPool } from "./lib/pool.mjs";
import * as eng from "../src/engine.js";
import { FastSim } from "../src/fastsim.js";
import { ageLower } from "../src/ages.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
export const YEARS = 5;
const DAYS = 365 * YEARS;
const SEED = 20261120;
export const SCENARIOS = { keep: 1, half: 0.5, stop: 0 };
const INTRO = Array.from({ length: YEARS }, (_, y) => ({ day: 365 * y, n: 10 }));
const scenario = (coverage) => ({ days: DAYS, coverage: [coverage], seeds: INTRO });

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
    const runs = eng.runScenario(model, base, inputs, scenario(t.coverage), { seed: SEED, from: t.from, to: t.to });
    // typed arrays do not survive JSON over IPC
    return runs.map((r) => ({ ...r, inc: Array.from(r.inc), incU5: Array.from(r.incU5), byAge: Array.from(r.byAge), byAge5: Array.from(r.byAge5), byYear: Array.from(r.byYear), reff: Array.from(r.reff), susc: Array.from(r.susc), vacc: Array.from(r.vacc) }));
  });
} else {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const N = +opt("--runs", 200);
  const meta = read("site/meta.json");
  const worlds = read("site/worlds.json");
  const only = opt("--only", null)?.split(",");
  const countries = meta.countries.filter((c) => !only || only.includes(c.iso));
  const CHUNK = 10;
  const tasks = [];
  for (const c of countries) for (const d of meta.diseases) for (const [s, coverage] of Object.entries(SCENARIOS)) {
    for (let from = 0; from < N; from += CHUNK) tasks.push({ iso: c.iso, disease: d.id, scenario: s, coverage, from, to: Math.min(N, from + CHUNK) });
  }
  console.log(`${tasks.length} tasks (${countries.length} countries, ${N} runs per scenario)`);
  const t0 = Date.now();
  const results = await runPool(new URL(import.meta.url), tasks, {
    threads: +opt("--threads", 0) || undefined,
    onProgress: (done, n) => { if (done % 50 === 0 || done === n) process.stdout.write(`\r${done}/${n} tasks, ${((Date.now() - t0) / 1000).toFixed(0)} s`); },
  });
  console.log("");

  const r = (v, sig = 4) => (v == null || !Number.isFinite(v) ? null : +v.toPrecision(sig));
  const rq = (q, sig = 4) => (q ? { lo: r(q.lo, sig), q1: r(q.q1, sig), med: r(q.med, sig), q3: r(q.q3, sig), hi: r(q.hi, sig) } : null);
  const rq3 = (q, sig = 4) => (q ? { lo: r(q.lo, sig), med: r(q.med, sig), hi: r(q.hi, sig) } : null);
  const band = (S, sig = 3) => ({ lo: S.lo.map((v) => r(v, sig)), q1: S.q1.map((v) => r(v, sig)), med: S.med.map((v) => r(v, sig)), q3: S.q3.map((v) => r(v, sig)), hi: S.hi.map((v) => r(v, sig)) });
  const band3 = (S, sig = 3) => ({ lo: S.lo.map((v) => r(v, sig)), med: S.med.map((v) => r(v, sig)), hi: S.hi.map((v) => r(v, sig)) });
  const runsFor = (iso, dis, s) => tasks.map((t, i) => [t, i]).filter(([t]) => t.iso === iso && t.disease === dis && t.scenario === s)
    .sort((a, b) => a[0].from - b[0].from).flatMap(([, i]) => results[i]);
  const yearEnds = Array.from({ length: YEARS }, (_, y) => Math.min(Math.ceil((365 * (y + 1)) / 7) - 1, Math.ceil(DAYS / 7) - 1));
  const monthly = (p) => Array.from({ length: YEARS * 12 + 1 }, (_, m) => (m === 0 ? 0 : r(p[Math.min(p.length - 1, Math.round((m * 365) / 12 / 7) - 1)], 3)));

  const overview = [];
  mkdirSync(join(root, "site/precomputed"), { recursive: true });
  for (const c of countries) {
    const out = { iso: c.iso, name: c.name, years: YEARS, runs: N, introduced: INTRO, seed: SEED, diseases: {} };
    for (const d of meta.diseases) {
      const base = read(`stores/prevail/formAssets/${c.iso.toLowerCase()}__${d.id}.json`);
      const inputs = read(`site/inputs/${c.iso}_${d.id}.json`);
      const prof = eng.immunityProfile(base, inputs);
      const diag = worlds.settings[`${c.iso}_${d.id}`];
      const D = {
        // lower bounds of the model's age groups (single years under five, then five-year groups): profile and byAge
        // are by these groups, byAge5 by five-year groups with the single years under five added into 0–4
        ages: ageLower(inputs.age_breaks),
        population: Math.round(prof.population), coverage: inputs.routine.coverage, coverage_year: inputs.routine.year, vaccine: inputs.routine.vaccine,
        R0: { mean: r(inputs.worlds.reduce((a, w) => a + w.R0 * w.w, 0), 3), ...eng.worldQuantiles(inputs.worlds, (w) => w.R0) },
        fitted: diag?.fitted ?? null,
        now: {
          reff: rq(prof.reff), pReffAbove1: r(prof.pReffAbove1, 3), susc: rq(prof.susc), infected: rq3(prof.infected),
          profile: prof.rows.map((x) => ({ unvaccinated: r(x.unvaccinated, 3), breakthrough: r(x.breakthrough, 3), vaccine: r(x.vaccine, 3), infection: r(x.infection + x.infected, 3), eff_susc: r(x.eff_susc, 3), population: Math.round(x.population) })),
          infections_per_year: diag?.infections_per_year ?? null, reported_per_year: diag?.reported_per_year ?? null, implied_reporting: diag?.implied_reporting ?? null,
          shiny: diag?.shiny ? { reff: diag.shiny.reff, susc: diag.shiny.susc } : null,
        },
        scenarios: {}, contrasts: {}, sample: {},
      };
      const all = {};
      for (const s of Object.keys(SCENARIOS)) {
        const runs = runsFor(c.iso, d.id, s);
        all[s] = runs;
        const S = eng.summariseRuns(runs);
        D.scenarios[s] = {
          inc: band(S.inc), incU5: band3(S.incU5), reff: band3(S.reff), susc: band3(S.susc), vacc: band3(S.vacc),
          total: rq(S.total), per100k: rq(S.per100k), under5: rq(S.under5), peak: rq3(S.peak),
          byYear: S.byYear.map((q) => rq(q)), byAge: S.byAge.map((q) => rq3(q)), byAge5: S.byAge5.map((q) => rq3(q)),
          // share of runs that have had more than 0.1% / 1% of the population infected within 12 months, by then
          p1k: { byYear: yearEnds.map((w) => r(S.p1k[w], 3)), monthly: monthly(S.p1k) },
          p100: { byYear: yearEnds.map((w) => r(S.p100[w], 3)), monthly: monthly(S.p100) },
          first: Object.fromEntries(Object.entries(S.first).map(([k, v]) => [k, { share: r(v.share, 3), ...(v.share ? { lo: r(v.lo), med: r(v.med), hi: r(v.hi) } : {}) }])),
        };
        // a dozen individual runs, as drawn: what single possible futures look like
        D.sample[s] = runs.slice(0, 12).map((x) => x.inc.map((v) => Math.round(v)));
      }
      for (const [a, b] of [["stop", "keep"], ["half", "keep"], ["stop", "half"]]) {
        const tot = eng.contrast(all[a], all[b]), u5 = eng.contrast(all[a], all[b], (x) => x.under5);
        D.contrasts[`${a}_vs_${b}`] = {
          total: rq(tot), pMore: r(tot.pAbove, 3), under5: rq(u5),
          per100k: rq(eng.contrast(all[a], all[b], (x) => (1e5 * x.total) / x.population)),
          byYear: Array.from({ length: YEARS }, (_, y) => rq3(eng.contrast(all[a], all[b], (x) => x.byYear[y]))),
          byAge: Array.from({ length: base.n_age }, (_, i) => rq3(eng.contrast(all[a], all[b], (x) => x.byAge[i]))),
          byAge5: all[a][0].byAge5.map((_, i) => rq3(eng.contrast(all[a], all[b], (x) => x.byAge5[i]))),
        };
      }
      // per-run scalars, for showing what drives the spread (the world each run drew, its R0 and its R today)
      const bands = eng.worldBands(inputs.worlds);
      D.runs = {
        // which third of the worlds (by R today, weighted) each run's world is in: "more", "mid" or "less" immune
        band: all.keep.map((x) => bands[x.world]),
        R0: all.keep.map((x) => r(x.R0, 4)), reff: all.keep.map((x) => r(x.reff[0], 4)),
        total: Object.fromEntries(Object.keys(SCENARIOS).map((s) => [s, all[s].map((x) => Math.round(x.total))])),
        under5: Object.fromEntries(Object.keys(SCENARIOS).map((s) => [s, all[s].map((x) => Math.round(x.under5))])),
        p100day: Object.fromEntries(Object.keys(SCENARIOS).map((s) => [s, all[s].map((x) => x.first.p100)])),
      };
      out.diseases[d.id] = D;
      const sc = D.scenarios, ct = D.contrasts.stop_vs_keep;
      overview.push({
        iso: c.iso, name: c.name, disease: d.id, population: D.population, coverage: D.coverage, coverage_year: D.coverage_year,
        reff: D.now.reff, pReffAbove1: D.now.pReffAbove1, susc: D.now.susc, fitted: D.fitted, implied_reporting: D.now.implied_reporting, shiny: D.now.shiny,
        pOutbreak: { keep: sc.keep.p100.byYear, half: sc.half.p100.byYear, stop: sc.stop.p100.byYear },
        // R in the middle run at the end of each year with routine immunisation maintained (the series is every 28 days)
        reffKeep: Array.from({ length: YEARS }, (_, y) => sc.keep.reff.med[Math.min(sc.keep.reff.med.length - 1, Math.round((365 * (y + 1)) / 28))]),
        yearsToOutbreak: { keep: sc.keep.first.p100, stop: sc.stop.first.p100 },
        total: { keep: sc.keep.total, stop: sc.stop.total }, under5: { keep: sc.keep.under5, stop: sc.stop.under5 },
        extra: ct.total, extraPer100k: ct.per100k, extraU5: ct.under5, pMore: ct.pMore,
      });
    }
    writeFileSync(join(root, `site/precomputed/${c.iso}.json`), JSON.stringify(out) + "\n");
  }
  if (!only) {
    writeFileSync(join(root, "site/precomputed/overview.json"), JSON.stringify({
      years: YEARS, runs: N, introduced: INTRO, seed: SEED, generated: new Date().toISOString().slice(0, 10), rows: overview,
    }, null, 1) + "\n");
  }
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
