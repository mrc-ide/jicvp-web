// RETIRED as the source of starting immunity. Starting immunity now comes from PREVAIL's calibration to serosurveys,
// shipped as site/inputs/<ISO>_<disease>.json; see scripts/worlds_summary.mjs. This script is kept because the pages
// still show two things only it produces: the year-by-year chart of modelled infections against reported cases, and
// the implied share of infections reported. It writes site/reconstruction.json, which scripts/worlds_summary.mjs
// carries forward into site/worlds.json.
//
// JICVP reconstruction v2: run PREVAIL's 1950-2025 history for an ensemble of "plausible worlds" per country x disease
// and write the starting immunity the site projects from. See scripts/history.mjs for what is rebuilt and why.
//
// A world is one combination of
//   R0        from the range in PREVAIL's own disease-parameter table (measles 12-18, diphtheria 1.7-4.3,
//             pertussis 12-17), on the values the site offers, weighted towards the table's central value
//   accuracy  how far true vaccination differs from reported coverage: the odds of being vaccinated multiplied by
//             0.5, 0.7, 1, 1.4 or 2 (see scripts/history.mjs)
//   seed      the random stream of the stochastic history, which sets where in its epidemic cycle a setting is today
// Each world's end state (susceptible, immune and currently infected people by age and vaccination stratum) is a
// starting point for projections; sampling across worlds carries the uncertainty in starting immunity forward.
//
// Writes site/inputs/<ISO>_<disease>.json (worlds + routine vaccination), updates the vaccine protection and waning
// arrays in stores/prevail/formAssets (the Skadi form assets), and site/reconstruction.json (diagnostics, including
// the same summaries for the inputs the Shiny JICVP shipped).
//
//   node scripts/reconstruct.mjs [--only PSE,SDN] [--diseases measles] [--seeds 2] [--threads 20]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { isWorker, serve, runPool } from "./lib/pool.mjs";
import { historyParams, loadRaw, vaccineArrays, routineHazards, DOSE1, YEAR0, TRANSMISSION_THRESHOLD } from "./history.mjs";
import { prepareParams, Xoshiro256Plus } from "../src/rng.js";
import { makeStepper } from "../src/engine.js";
import { FastSim } from "../src/fastsim.js";
import { immunity } from "../src/reff.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));

export const R0_WEIGHTS = {
  measles: { 12: 1, 13: 2, 14: 3, 15: 4, 16: 3, 17: 2, 18: 1 },
  diphtheria: { 2: 2, 3: 2, 4: 1 },
  pertussis: { 12: 3, 13: 4, 14: 6, 15: 7 },
};
export const ACCURACY_WEIGHTS = { 0.5: 1, 0.7: 2, 1: 4, 1.4: 2, 2: 1 };

function compartments(sim, nAge, nVacc) {
  const n3 = nAge * nVacc, st = sim.state, ix = sim.idx;
  const S = new Float64Array(n3), I = new Float64Array(n3), R = new Float64Array(n3);
  for (let e = 0; e < n3; e++) {
    S[e] = st[ix.S.start + e];
    I[e] = st[ix.E.start + e] + st[ix.I.start + e] + st[ix.Is.start + e];
    R[e] = st[ix.R.start + e] + st[ix.Rc.start + e];
  }
  return { S, I, R };
}

if (isWorker) {
  const model = { wasm: await FastSim.compile(readFileSync(join(root, "build/model.wasm"))) };
  serve((t) => {
    const raw = loadRaw(t.iso, t.disease);
    const { params: p, days } = historyParams(t.iso, t.disease, { R0: t.R0, accuracy: t.accuracy }, raw);
    const nAge = p.n_age, nVacc = p.n_vacc, n3 = nAge * nVacc;
    const sim = makeStepper(model, prepareParams(p), Xoshiro256Plus.fromSeed(t.rngSeed));
    const yearly = [];
    let acc = 0, acc5 = 0;
    const nc = sim.idx.new_case.start;
    for (let d = 1; d <= days; d++) {
      sim.step(1);
      for (let e = 0; e < n3; e++) { const v = sim.state[nc + e]; acc += v; if (e % nAge === 0) acc5 += v; }
      if (d % 365 === 0) { yearly.push([acc, acc5]); acc = 0; acc5 = 0; }
    }
    const { S, I, R } = compartments(sim, nAge, nVacc);
    sim.done();
    const other = Float64Array.from(I, (v, e) => v + R[e]);
    const im = immunity({ S, other, prot: p.age_vaccination_beta_modifier, contact: p.contact_matrix, nAge, nVacc, R0: t.R0 });
    const round = (a) => Array.from(a, (v) => Math.round(v));
    return {
      R0: t.R0, accuracy: t.accuracy, seed: t.seed,
      S0: round(S), Rpop0: round(R), I0: round(I),
      reff: im.reff, susc: im.susc, vacc: im.vacc, population: im.population, infected: I.reduce((a, b) => a + b, 0),
      suscByAge: im.suscByAge, popByAge: im.popByAge,
      yearly: yearly.slice(-25).map((y) => Math.round(y[0])), yearlyU5: yearly.slice(-25).map((y) => Math.round(y[1])),
    };
  });
} else {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const meta = read("site/meta.json");
  const shiny = read("data-raw/shiny_immunity.json");
  const only = opt("--only", null)?.split(",");
  const onlyDis = opt("--diseases", null)?.split(",");
  const nSeeds = +opt("--seeds", 2);
  const countries = meta.countries.filter((c) => !only || only.includes(c.iso));
  const diseases = meta.diseases.filter((d) => !onlyDis || onlyDis.includes(d.id));
  const tasks = [];
  for (const c of countries) for (const d of diseases) {
    for (const [R0, wR] of Object.entries(R0_WEIGHTS[d.id])) for (const [accuracy, wA] of Object.entries(ACCURACY_WEIGHTS)) for (let seed = 1; seed <= nSeeds; seed++) {
      tasks.push({ iso: c.iso, disease: d.id, R0: +R0, accuracy: +accuracy, seed, weight: (wR * wA) / nSeeds,
        rngSeed: 7919 * seed + 104729 * +R0 + Math.round(1000 * +accuracy) + c.iso.charCodeAt(0) * 31 + c.iso.charCodeAt(2) });
    }
  }
  console.log(`${tasks.length} historical runs (${countries.length} countries x ${diseases.length} diseases)`);
  const t0 = Date.now();
  const results = await runPool(new URL(import.meta.url), tasks, {
    threads: +opt("--threads", 0) || undefined,
    onProgress: (done, n) => { if (done % 20 === 0 || done === n) process.stdout.write(`\r${done}/${n} runs, ${((Date.now() - t0) / 1000).toFixed(0)} s`); },
  });
  console.log("");

  const sig = (v, n = 4) => (v == null || !Number.isFinite(v) ? null : +v.toPrecision(n));
  const wq = (items, f, q) => { // weighted quantile
    const s = items.map((x) => [f(x), x.weight]).sort((a, b) => a[0] - b[0]);
    const tot = s.reduce((a, b) => a + b[1], 0);
    let acc = 0;
    for (const [v, w] of s) { acc += w; if (acc >= q * tot) return v; }
    return s.at(-1)[0];
  };
  const wmean = (items, f) => items.reduce((a, x) => a + f(x) * x.weight, 0) / items.reduce((a, x) => a + x.weight, 0);
  const diag = existsSync(join(root, "site/reconstruction.json")) && (only || onlyDis) ? read("site/reconstruction.json") : { settings: {} };
  for (const c of countries) for (const d of diseases) {
    const raw = loadRaw(c.iso, d.id);
    const worlds = tasks.map((t, i) => ({ ...t, ...results[i] })).filter((w) => w.iso === c.iso && w.disease === d.id);
    const wTot = worlds.reduce((a, w) => a + w.weight, 0);
    const H = raw.H, p = H.params, nAge = p.n_age, nVacc = p.n_vacc;
    const { info } = historyParams(c.iso, d.id, { R0: +Object.keys(R0_WEIGHTS[d.id])[0], accuracy: 1 }, raw);
    const va = vaccineArrays(meta, d.id, nAge, nVacc);
    // the Skadi form asset: scenario-independent parameters, with the corrected protection and waning arrays
    const basePath = `stores/prevail/formAssets/${c.iso.toLowerCase()}__${d.id}.json`;
    const base = read(basePath);
    base.age_vaccination_beta_modifier = va.age_vaccination_beta_modifier;
    base.short_term_waning = va.short_term_waning;
    base.long_term_waning = va.long_term_waning;
    writeFileSync(join(root, basePath), JSON.stringify(base, null, 2) + "\n");
    // routine vaccination going forward: dose 1 by coverage, later doses as rates (at accuracy 1)
    const later = routineHazards({ nAge, nVacc, agingRate: p.aging_rate, cov: info.coverage_latest, ageGroups: info.ageGroups, accuracy: 1 });
    later[info.ageGroups[0]] = 0;
    const pop = H.population_final, popTot = pop.reduce((a, b) => a + b, 0);
    const old = shiny.settings[`${c.iso}_${d.id}`] ?? null; // the inputs the Shiny JICVP shipped, summarised the same way
    const out = {
      iso: c.iso, disease: d.id, version: 2, year_start: H.year_end,
      dims: { n_age: nAge, n_vacc: nVacc, n_risk: 1 }, age_breaks: "0;5;10;15;20;25;30;35;40;45;50;55;60;65;70;75;80;Inf",
      routine: {
        vaccine: DOSE1[d.id], year: info.latest_year, coverage: info.coverage_latest.map((v) => sig(v)), age_groups: info.ageGroups,
        dose1_age: info.ageGroups[0], later,
      },
      circulating: { now: info.circulating_now, last_year: info.last_circulating, threshold_per_million: TRANSMISSION_THRESHOLD },
      vaccine: info.vaccine,
      seed_age_weights: pop.map((v) => v / popTot),
      worlds: worlds.map((w) => ({
        R0: w.R0, accuracy: w.accuracy, seed: w.seed, w: sig(w.weight / wTot, 6), reff: sig(w.reff), susc: sig(w.susc), vacc: sig(w.vacc),
        population: Math.round(w.population), infected: Math.round(w.infected), S0: w.S0, Rpop0: w.Rpop0, I0: w.I0,
      })),
    };
    writeFileSync(join(root, `site/inputs/${c.iso}_${d.id}.json`), JSON.stringify(out) + "\n");
    const rep = raw.V.cases?.[d.id];
    const years = Array.from({ length: 25 }, (_, i) => H.year_end - 25 + i);
    const repBy = (y) => { const i = rep ? rep.year.indexOf(y) : -1; return i >= 0 ? rep.cases[i] : null; };
    const recent = years.slice(-10);
    const repMean = (() => { const v = recent.map(repBy).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; })();
    const infMean = (w) => w.yearly.slice(-10).reduce((a, b) => a + b, 0) / 10;
    diag.settings[`${c.iso}_${d.id}`] = {
      iso: c.iso, disease: d.id, n_worlds: worlds.length, coverage: out.routine.coverage, coverage_year: info.latest_year,
      circulating_now: info.circulating_now, last_circulating: info.last_circulating,
      population: Math.round(wmean(worlds, (w) => w.population)),
      reff: { lo: sig(wq(worlds, (w) => w.reff, 0.025)), q1: sig(wq(worlds, (w) => w.reff, 0.25)), med: sig(wq(worlds, (w) => w.reff, 0.5)), q3: sig(wq(worlds, (w) => w.reff, 0.75)), hi: sig(wq(worlds, (w) => w.reff, 0.975)) },
      p_reff_above_1: sig(worlds.filter((w) => w.reff > 1).reduce((a, w) => a + w.weight, 0) / wTot, 3),
      susc: { lo: sig(wq(worlds, (w) => w.susc, 0.025)), med: sig(wq(worlds, (w) => w.susc, 0.5)), hi: sig(wq(worlds, (w) => w.susc, 0.975)) },
      suscByAge: Array.from({ length: nAge }, (_, a) => sig(wmean(worlds, (w) => w.suscByAge[a]), 3)),
      infections_per_year: { lo: Math.round(wq(worlds, infMean, 0.025)), med: Math.round(wq(worlds, infMean, 0.5)), hi: Math.round(wq(worlds, infMean, 0.975)) },
      reported_per_year: repMean == null ? null : Math.round(repMean),
      implied_reporting: repMean == null ? null : { lo: sig(repMean / wq(worlds, infMean, 0.975), 2), med: sig(repMean / wq(worlds, infMean, 0.5), 2), hi: sig(repMean / Math.max(1, wq(worlds, infMean, 0.025)), 2) },
      history: { years, reported: years.map(repBy), infections_med: years.map((_, i) => Math.round(wq(worlds, (w) => w.yearly[i], 0.5))), infections_lo: years.map((_, i) => Math.round(wq(worlds, (w) => w.yearly[i], 0.025))), infections_hi: years.map((_, i) => Math.round(wq(worlds, (w) => w.yearly[i], 0.975))) },
      by_R0: Object.fromEntries(Object.keys(R0_WEIGHTS[d.id]).map((r) => { const ws = worlds.filter((w) => w.R0 === +r); return [r, { reff: sig(wq(ws, (w) => w.reff, 0.5)), susc: sig(wq(ws, (w) => w.susc, 0.5)) }]; })),
      shiny: old,
    };
    const s = diag.settings[`${c.iso}_${d.id}`];
    console.log(`${c.iso} ${d.id.padEnd(10)} ${info.circulating_now ? "circulating" : `off since ${info.last_circulating}`.padEnd(11)} cov ${out.routine.coverage.map((v) => (100 * v).toFixed(0)).join("/")}%  Reff ${s.reff.med.toFixed(2)} [${s.reff.lo.toFixed(2)}, ${s.reff.hi.toFixed(2)}] P(>1) ${(100 * s.p_reff_above_1).toFixed(0)}%  susc ${(100 * s.susc.med).toFixed(1)}%  inf/yr ${s.infections_per_year.med}  reporting ${s.implied_reporting ? (100 * s.implied_reporting.med).toFixed(2) + "%" : "-"}  | shipped: Reff ${old?.reff?.toFixed(2) ?? "-"} susc ${old ? (100 * old.susc).toFixed(1) + "%" : "-"}`);
  }
  diag.generated = new Date().toISOString().slice(0, 10);
  diag.method = { R0_weights: R0_WEIGHTS, accuracy_weights: ACCURACY_WEIGHTS, seeds: nSeeds, year0: YEAR0 };
  writeFileSync(join(root, "site/reconstruction.json"), JSON.stringify(diag, null, 1) + "\n");
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
