// The JICVP model engine: builds PREVAIL's parameters for a scenario and runs particles of the Skadi-built model
// (PREVAIL's odin2 model compiled to JavaScript) with dust2-js. Pure functions, no DOM: used by the Web Workers in the
// page, by scripts/precompute.mjs and by tests/validate.mjs in node.
//
// Inputs per country x disease:
//   base    the Skadi form asset (stores/prevail/formAssets/<iso>__<disease>.json): every parameter that does not
//           depend on the scenario
//   inputs  site/inputs/<ISO>_<disease>.json: S0/Rpop0 for each R0, the pre-crisis daily vaccination probabilities,
//           where introduced infections are placed by age, the model dimensions
//
// A scenario:
//   { R0, days,
//     coverage: [c_0, c_1, ...]   routine vaccination in year y relative to pre-crisis (1 = maintained, 0 = stopped,
//                                 1.5 = 50% above); applied as min(pre-crisis daily probability * c, 1)
//     seeds: [{ day, n }]         infections introduced on a day (placed in unvaccinated susceptibles by age, in
//                                 proportion to the population, as PREVAIL does)
//     campaign: null | { day, duration, coverage, ages: [age group indices, 0-based] }
//                                 a reactive campaign giving one more dose to a share `coverage` of the targeted ages
//                                 over `duration` days, on top of routine vaccination }
import { System } from "@reside-ic/dust2";
import { MontyRandom, DeterministicRandom, Xoshiro256Plus, loadGenerator, prepareParams, quantile } from "./rng.js";

export { loadGenerator, quantile, MontyRandom, DeterministicRandom, Xoshiro256Plus };

export const YEAR = 365;
export const MONTH = 365 / 12;

// Place n introduced infections into age groups with probabilities w (as R's sample(prob = w, replace = TRUE))
function sampleAges(n, w, uniform) {
  const c = new Array(w.length).fill(0);
  for (let s = 0; s < n; s++) {
    let u = uniform(), a = 0;
    while (a < w.length - 1 && u >= w[a]) { u -= w[a]; a++; }
    c[a]++;
  }
  return c;
}

// Model parameters for one scenario. `uniform` places the introduced infections (pass the run's own stream so every
// scenario of a run gets the same ages). Mirrors PREVAIL::prepare_future_data(), without its multi-year seeding bug.
export function buildParams(base, inputs, sc, uniform = Math.random) {
  const { n_age, n_vacc, n_risk } = inputs.dims;
  const n3 = n_age * n_vacc * n_risk;
  const init = inputs.by_R0[String(sc.R0)];
  if (!init) throw new Error(`no starting immunity for R0 = ${sc.R0}`);
  const years = Math.max(1, Math.ceil(sc.days / YEAR));
  const cov = (y) => sc.coverage[Math.min(y, sc.coverage.length - 1)] ?? 1;

  // vaccination change points: the start of each year, and the start and end of a campaign
  const camp = sc.campaign && sc.campaign.coverage > 0 && sc.campaign.duration > 0 ? sc.campaign : null;
  const tSet = new Set(Array.from({ length: years }, (_, y) => y * YEAR));
  if (camp) { tSet.add(camp.day); tSet.add(camp.day + camp.duration); }
  const tt = [...tSet].filter((t) => t >= 0).sort((a, b) => a - b);
  const pc = camp ? 1 - Math.pow(1 - Math.min(camp.coverage, 0.999), 1 / camp.duration) : 0;
  const campAges = new Set(camp ? camp.ages : []);
  const vacc = new Array(n3 * tt.length);
  tt.forEach((t, s) => {
    const c = cov(Math.floor(t / YEAR));
    const inCamp = camp && t >= camp.day && t < camp.day + camp.duration;
    for (let k = 0; k < n_risk; k++) {
      for (let j = 0; j < n_vacc; j++) {
        for (let i = 0; i < n_age; i++) {
          const e = i + n_age * (j + n_vacc * k);
          let p = Math.min(inputs.vacc_daily_precrisis[e] * c, 1);
          // the model never vaccinates the top two strata (j >= n_vacc - 1, 1-based), so neither does a campaign
          if (inCamp && campAges.has(i) && j < n_vacc - 2) p = 1 - (1 - p) * (1 - pc);
          vacc[s * n3 + e] = p;
        }
      }
    }
  });

  const p = { ...base };
  p.vaccination_coverage = vacc;
  p.tt_vaccination_coverage = tt;
  p.no_vacc_changes = tt.length;
  p.R0 = [sc.R0];
  p.tt_R0 = [0];
  p.no_R0_changes = 1;
  p.S0 = init.S0.slice();
  p.Rpop0 = init.Rpop0.slice();
  p.I0 = new Array(n3).fill(0);

  // introductions: a one-day pulse on each seeding day (constant interpolation between change points)
  const seeds = (sc.seeds ?? []).filter((s) => s.n > 0 && s.day >= 0 && s.day < sc.days).sort((a, b) => a.day - b.day);
  const st = [...new Set([0, ...seeds.flatMap((s) => [s.day, s.day + 1])])].sort((a, b) => a - b);
  const seeded = new Array(n3 * st.length).fill(0);
  for (const s of seeds) {
    const counts = s.ages ?? sampleAges(Math.round(s.n), inputs.seed_age_weights, uniform);
    const k = st.indexOf(s.day);
    for (let a = 0; a < n_age; a++) seeded[k * n3 + a] += counts[a];
  }
  p.seeded = seeded;
  p.tt_seeded = st;
  p.no_seeded_changes = st.length;
  return prepareParams(p);
}

// State layout of a built system: start/length of each variable
function layout(sys) {
  const idx = sys._statePacker._idx;
  const get = (k) => ({ start: idx[k].start, length: idx[k].length ?? 1 });
  return {
    Reff: get("Reff"), S: get("S"), E: get("E"), I: get("I"), R: get("R"), Is: get("Is"), Rc: get("Rc"),
    new_case: get("new_case"),
  };
}

/**
 * Run one particle of a scenario. Returns weekly summaries (week w = days 7w+1 .. 7w+7; the last may be short):
 *   inc[w]     new infections in week w (all ages)
 *   byAge[a]   infections over the whole run by age group
 *   byYear[y]  infections in year y (days 365y+1 .. 365y+365)
 *   reff[w+1]  effective reproduction number at day 0 and at the end of each week
 *   susc[w+1]  effective susceptibility: sum of S weighted by (1 - vaccine protection) / population
 *   vacc[w+1]  share of the population in a vaccinated stratum
 *   first      { 100: day, 1000: day } first day cumulative infections reach the threshold (null if never)
 *   total      infections over the run
 * `random`: a MontyRandom (stochastic) or a DeterministicRandom.
 */
export function runParticle(generator, params, days, random) {
  const sys = System.createDiscrete(generator, params, 0, 1, 1, undefined, random);
  sys.setStateInitial();
  const L = layout(sys);
  const nAge = params.n_age, nVacc = params.n_vacc, nRisk = params.n_risk;
  const n3 = nAge * nVacc * nRisk;
  const prot = params.age_vaccination_beta_modifier.map((m) => Math.min(Math.max(m, 0), 1));
  const W = Math.ceil(days / 7);
  const inc = new Float64Array(W), byAge = new Float64Array(nAge), byYear = new Float64Array(Math.ceil(days / YEAR));
  const reff = new Float64Array(W + 1), susc = new Float64Array(W + 1), vacc = new Float64Array(W + 1);
  const first = { 100: null, 1000: null };
  let cum = 0;

  const snapshot = (st, w) => {
    reff[w] = st.get(L.Reff.start);
    let pop = 0, sEff = 0, vac = 0;
    for (const c of [L.S, L.E, L.I, L.R, L.Is, L.Rc]) {
      for (let e = 0; e < n3; e++) {
        const v = st.get(c.start + e);
        pop += v;
        const j = Math.floor(e / nAge) % nVacc;
        if (j > 0) vac += v;
        if (c === L.S) sEff += v * (1 - prot[e]);
      }
    }
    susc[w] = pop > 0 ? sEff / pop : 0;
    vacc[w] = pop > 0 ? vac / pop : 0;
  };

  snapshot(sys.state.getParticle(0), 0);
  for (let d = 1; d <= days; d++) {
    sys.runToTime(d);
    const st = sys.state.getParticle(0);
    let today = 0;
    for (let e = 0; e < n3; e++) {
      const v = st.get(L.new_case.start + e);
      today += v;
      byAge[e % nAge] += v;
    }
    const w = Math.floor((d - 1) / 7);
    inc[w] += today;
    byYear[Math.floor((d - 1) / YEAR)] += today;
    cum += today;
    if (first[100] === null && cum >= 100) first[100] = d;
    if (first[1000] === null && cum >= 1000) first[1000] = d;
    if (d % 7 === 0 || d === days) snapshot(st, w + 1);
    // the model's Reff is only computed from the first step on (its initial value is R0 itself)
    if (d === 1) reff[0] = st.get(L.Reff.start);
  }
  return { inc, byAge, byYear, reff, susc, vacc, first, total: cum };
}

// Seeded per-run streams: run r of any scenario uses the same seed, so scenarios are compared on common random numbers
// (same introduced ages, same early draws) and their differences are less noisy.
export function runStreams(seed, r) {
  const rng = Xoshiro256Plus.fromSeed(seed * 100003 + r);
  return { uniform: () => rng.random(), random: new MontyRandom(rng) };
}

export function runScenario(generator, base, inputs, sc, { seed = 1, from = 0, to = 1, deterministic = false, onRun } = {}) {
  const out = [];
  for (let r = from; r < to; r++) {
    if (deterministic) {
      const params = buildParams(base, inputs, sc, () => 0.5);
      out.push(runParticle(generator, params, sc.days, new DeterministicRandom()));
    } else {
      const { uniform, random } = runStreams(seed, r);
      const params = buildParams(base, inputs, sc, uniform);
      out.push(runParticle(generator, params, sc.days, random));
    }
    onRun?.(r);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Summaries across runs (also used by the page). Never subtract medians: contrasts are taken within each run, then
// summarised.
const Q = [0.025, 0.25, 0.5, 0.75, 0.975];
export function quantiles(values) {
  const s = Float64Array.from(values).sort();
  return { lo: quantile(s, 0.025), q1: quantile(s, 0.25), med: quantile(s, 0.5), q3: quantile(s, 0.75), hi: quantile(s, 0.975) };
}

function seriesQ(runs, key) {
  const n = runs[0][key].length;
  const out = { lo: [], q1: [], med: [], q3: [], hi: [] };
  for (let t = 0; t < n; t++) {
    const q = quantiles(runs.map((r) => r[key][t]));
    for (const k of Object.keys(out)) out[k].push(q[k]);
  }
  return out;
}

export function summariseRuns(runs, population) {
  const W = runs[0].inc.length;
  const cumRuns = runs.map((r) => {
    const c = new Float64Array(W);
    let s = 0;
    for (let w = 0; w < W; w++) { s += r.inc[w]; c[w] = s; }
    return c;
  });
  const pOver = (thr) => Array.from({ length: W }, (_, w) => cumRuns.filter((c) => c[w] >= thr).length / runs.length);
  const firstQ = (thr) => {
    const d = runs.map((r) => r.first[thr]).filter((v) => v !== null);
    return { share: d.length / runs.length, ...(d.length ? quantiles(d) : {}) };
  };
  const nAge = runs[0].byAge.length;
  return {
    n: runs.length,
    weeks: W,
    inc: seriesQ(runs, "inc"),
    cum: seriesQ(cumRuns.map((c) => ({ c })), "c"),
    reff: seriesQ(runs, "reff"),
    susc: seriesQ(runs, "susc"),
    vacc: seriesQ(runs, "vacc"),
    p100: pOver(100),
    p1000: pOver(1000),
    first100: firstQ(100),
    first1000: firstQ(1000),
    total: quantiles(runs.map((r) => r.total)),
    totalPer100k: population ? quantiles(runs.map((r) => (1e5 * r.total) / population)) : null,
    peak: quantiles(runs.map((r) => Math.max(...r.inc))),
    byAge: Array.from({ length: nAge }, (_, a) => quantiles(runs.map((r) => r.byAge[a]))),
    totals: runs.map((r) => r.total),
  };
}

// paired contrast: per run, a - b (runs share their random streams), summarised
export function contrast(runsA, runsB) {
  const n = Math.min(runsA.length, runsB.length);
  const d = Array.from({ length: n }, (_, i) => runsA[i].total - runsB[i].total);
  return { ...quantiles(d), pAbove: d.filter((v) => v > 0).length / n };
}

// population (model) at the start, from the starting state
export function startPopulation(inputs, R0) {
  const init = inputs.by_R0[String(R0)];
  let s = 0;
  for (let e = 0; e < init.S0.length; e++) s += Math.trunc(init.S0[e]) + Math.trunc(init.Rpop0[e]);
  return s;
}

// immunity profile by age group at the start: counts of [susceptible (unvaccinated), vaccinated but susceptible,
// recovered/immune unvaccinated, recovered/immune vaccinated], and effective susceptibility by age
export function immunityProfile(base, inputs, R0) {
  const { n_age, n_vacc } = inputs.dims;
  const init = inputs.by_R0[String(R0)];
  const prot = base.age_vaccination_beta_modifier.map((m) => Math.min(Math.max(m, 0), 1));
  const rows = [];
  let pop = 0, eff = 0;
  for (let i = 0; i < n_age; i++) {
    const r = { age: i, s_unvacc: 0, s_vacc: 0, s_vacc_eff: 0, r_unvacc: 0, r_vacc: 0 };
    for (let j = 0; j < n_vacc; j++) {
      const e = i + n_age * j;
      const S = Math.trunc(init.S0[e]), R = Math.trunc(init.Rpop0[e]);
      if (j === 0) { r.s_unvacc += S; r.r_unvacc += R; } else { r.s_vacc += S; r.r_vacc += R; r.s_vacc_eff += S * (1 - prot[e]); }
    }
    r.total = r.s_unvacc + r.s_vacc + r.r_unvacc + r.r_vacc;
    r.eff_susc = r.total > 0 ? (r.s_unvacc + r.s_vacc_eff) / r.total : 0;
    pop += r.total;
    eff += r.s_unvacc + r.s_vacc_eff;
    rows.push(r);
  }
  return { rows, population: pop, effSusc: eff / pop, threshold: 1 / R0 };
}
