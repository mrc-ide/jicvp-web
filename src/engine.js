// The JICVP model engine: builds PREVAIL's parameters for a scenario and runs the Skadi-built model (PREVAIL's odin2
// model compiled to JavaScript, and from that mechanically to WebAssembly). Pure functions, no DOM: used by the Web
// Workers in the page, by scripts/precompute.mjs, and by the tests in node.
//
// Inputs per country x disease:
//   base    the Skadi form asset (stores/prevail/formAssets/<iso>__<disease>.json): every parameter that does not
//           depend on the scenario
//   inputs  site/inputs/<ISO>_<disease>.json, written by PREVAIL::write_jicvp_inputs() from a calibration to
//           serosurveys: the latest routine coverage, and an ensemble of "worlds", each one posterior draw run to the
//           start of 2026: { R0, S0, Rpop0, I0, population, reff, susc, w, params }. `params` holds the parameters
//           fitted for that draw (vaccine protection and waning, maternal protection), which override the form asset
//
// Every run draws one world by weight, so results carry the uncertainty in R0, in how many children vaccination
// protected and in how much infection went unrecorded, as well as chance. Run r of every scenario uses the same world
// and the same random stream, so scenarios are compared like with like.
//
// A scenario:
//   { days,
//     coverage: [c_0, c_1, ...]   routine vaccination in year y relative to the latest reported coverage
//                                 (1 = maintained, 0 = stopped, 1.5 = half as much again, capped at 99% coverage)
//     seeds: [{ day, n }]         infections introduced on a day (into unvaccinated susceptibles, by age in proportion
//                                 to the population, as PREVAIL does)
//     campaign: null | { day, duration, coverage, below: age in years (every age group that ends by then; Infinity for everyone) }
//                                 a reactive campaign: one more dose to a share `coverage` of the targeted ages
//     immunity: null | "more" | "less"
//                                 draw only from the weighted third of worlds with the lowest ("more" immune) or
//                                 highest ("less" immune) effective reproduction number today (default: all worlds)
//     population: null | number   model a population of this size with the national age and immunity profile
//     gap: 0..1                   local immunity gap: this share of vaccinated children under 15 who are protected
//                                 only by vaccination are instead unvaccinated and susceptible
//     ongoing: true | false       start with the infections circulating in the world today (default true)
//     r0Factor: number            how readily the disease spreads from now on, as a multiple of each fitted run's own R0
//                                 (default 1: the fitted R0). It scales the projection only; the starting state is the
//                                 fitted run's, untouched }
//
// A model is { generator, wasm }: the evaluated JavaScript generator (rng.js loadGenerator) and, when available, the
// compiled WebAssembly module (fastsim.js). Both give identical results; WebAssembly is about four times faster.
import { MontyRandom, DeterministicRandom, Xoshiro256Plus, loadGenerator, prepareParams } from "./rng.js";
import { Sim } from "./sim.js";
import { YEAR, worldSubset } from "./summary.js";
import { reproduction, maternalProtection } from "./reff.js";
import { ageLower, under5Groups, toFiveYear } from "./ages.js";

export { loadGenerator, MontyRandom, DeterministicRandom, Xoshiro256Plus };
export * from "./summary.js";

export const MAX_COVERAGE = 0.99;
const odds = (c) => { const x = Math.min(Math.max(c, 0), MAX_COVERAGE); return x / (1 - x); };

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

/** The world of each run, among the worlds the scenario allows (all of them, or the more- or less-immune third; see
 *  worldSubset in summary.js). Run r always maps to the same world whatever the number of runs (a golden-ratio
 *  sequence along the cumulative weights), so more runs refine fewer. */
export function worldOfRun(inputs, sc, r) {
  const idx = worldSubset(inputs.worlds, sc);
  const tot = idx.reduce((a, i) => a + inputs.worlds[i].w, 0);
  const u = (0.5 + r * 0.6180339887498949) % 1;
  let acc = 0;
  for (const i of idx) { acc += inputs.worlds[i].w / tot; if (u < acc) return i; }
  return idx[idx.length - 1];
}

/** The model parameters of one world: the form asset with the world's own fitted values (its `params`) laid over it.
 *  The files give vaccine waning (short_term_waning, long_term_waning) by stratum, the same at every age; the model
 *  takes it by age group and stratum, so each stratum's value is repeated over the age groups, as PREVAIL's
 *  waning_by_age() does (flat, age group varying fastest). */
export function worldBase(base, world) {
  const p = world.params ? { ...base, ...world.params } : { ...base };
  for (const k of ["short_term_waning", "long_term_waning"]) {
    const x = p[k];
    if (Array.isArray(x) && x.length === p.n_vacc && p.n_age > 1) p[k] = Array.from({ length: p.n_age * p.n_vacc }, (_, e) => x[Math.floor(e / p.n_age)]);
  }
  return p;
}

/** Starting state for one run: the world's state, optionally rescaled to a population and with a
 *  local immunity gap. Returns integer arrays [age + nAge * stratum]. */
export function startState(inputs, world, sc, uniform = () => 0.5) {
  const { n_age: nAge, n_vacc: nVacc } = inputs.dims;
  const n3 = nAge * nVacc;
  const f = sc.population ? sc.population / world.population : 1;
  const S = Float64Array.from(world.S0, (v) => v * f);
  const R = Float64Array.from(world.Rpop0, (v) => v * f);
  const I = Float64Array.from(world.I0 ?? new Array(n3).fill(0), (v) => v * f);
  if (sc.ongoing === false) for (let e = 0; e < n3; e++) { R[e] += I[e]; I[e] = 0; }
  if (sc.gap > 0) {
    // children under 15: every model age group that ends by age 15
    const lower = ageLower(inputs.age_breaks);
    const under15 = lower.map((x, i) => i).filter((i) => i < lower.length - 1 && lower[i + 1] <= 15);
    for (const i of under15) for (let v = 1; v < nVacc; v++) {
      const move = Math.min(1, sc.gap) * S[i + nAge * v];
      S[i + nAge * v] -= move;
      S[i] += move;
    }
  }
  if (world.exact) return { S0: Array.from(S), Rpop0: Array.from(R), I0: Array.from(I), population: world.population };
  // whole people: round, but keep the expected number of current infections when scaling to a small population
  const sround = (x) => Math.floor(x) + (uniform() < x - Math.floor(x) ? 1 : 0);
  const S0 = Array.from(S, Math.round), Rpop0 = Array.from(R, Math.round), I0 = Array.from(I, f === 1 ? Math.round : sround);
  let population = 0;
  for (let e = 0; e < n3; e++) population += S0[e] + Rpop0[e] + I0[e];
  return { S0, Rpop0, I0, population };
}

/** daily vaccination probabilities [age + nAge * stratum] for a year at relative coverage `rel` */
export function routine(base, inputs, world, rel) {
  const { n_age: nAge, n_vacc: nVacc } = inputs.dims;
  const n3 = nAge * nVacc;
  const h = new Array(n3).fill(0);
  if (inputs.vacc_daily_precrisis) { // inputs in the Shiny JICVP's format (used to validate against R)
    for (let e = 0; e < n3; e++) h[e] = Math.min(inputs.vacc_daily_precrisis[e] * rel, 1);
    return h;
  }
  if (!(rel > 0)) return h;
  const r = inputs.routine, acc = world.accuracy ?? 1;
  h[r.dose1_age] = Math.min(1, acc * base.aging_rate[r.dose1_age] * odds(rel * r.coverage[0]));
  for (let e = 0; e < n3; e++) if (r.later[e] > 0) h[e] = Math.min(1, acc * rel * r.later[e]);
  return h;
}

// Model parameters for one run of a scenario. `uniform` places the introduced infections (pass the run's own stream
// so every scenario of a run gets the same ages). Mirrors PREVAIL::prepare_future_data(), without its multi-year
// seeding bug.
export function buildParams(form, inputs, world, sc, uniform = Math.random) {
  // the world's fitted parameters (vaccine protection and waning, maternal protection) override the form asset's
  const base = worldBase(form, world);
  const { n_age, n_vacc, n_risk } = inputs.dims;
  const n3 = n_age * n_vacc * n_risk;
  const years = Math.max(1, Math.ceil(sc.days / YEAR));
  const cov = (y) => sc.coverage[Math.min(y, sc.coverage.length - 1)] ?? 1;
  const start = startState(inputs, world, sc, uniform);

  // vaccination change points: the start of each year, and the start and end of a campaign
  const camp = sc.campaign && sc.campaign.coverage > 0 && sc.campaign.duration > 0 ? sc.campaign : null;
  const tSet = new Set(Array.from({ length: years }, (_, y) => y * YEAR));
  if (camp) { tSet.add(camp.day); tSet.add(camp.day + camp.duration); }
  const tt = [...tSet].filter((t) => t >= 0).sort((a, b) => a - b);
  const pc = camp ? 1 - Math.pow(1 - Math.min(camp.coverage, 0.999), 1 / camp.duration) : 0;
  // the age groups a campaign targets, from the inputs file's own age groups
  const lower = ageLower(inputs.age_breaks);
  const campAges = new Set(camp ? lower.map((a, i) => i).filter((i) => (i < lower.length - 1 ? lower[i + 1] : Infinity) <= camp.below) : []);
  const vacc = new Array(n3 * tt.length);
  const byYear = new Map();
  tt.forEach((t, s) => {
    const y = Math.floor(t / YEAR);
    if (!byYear.has(y)) byYear.set(y, routine(base, inputs, world, cov(y)));
    const h = byYear.get(y);
    const inCamp = camp && t >= camp.day && t < camp.day + camp.duration;
    for (let j = 0; j < n_vacc; j++) {
      for (let i = 0; i < n_age; i++) {
        const e = i + n_age * j;
        let p = h[e];
        // the model never vaccinates the top two strata (j >= n_vacc - 1, 1-based), so neither does a campaign
        if (inCamp && campAges.has(i) && j < n_vacc - 2) p = 1 - (1 - p) * (1 - pc);
        vacc[s * n3 + e] = p;
      }
    }
  });

  const p = { ...base };
  p.vaccination_coverage = vacc;
  p.tt_vaccination_coverage = tt;
  p.no_vacc_changes = tt.length;
  // R0 from now on: the fitted run's own, times the scenario's factor (exactly 1 unless the user moved the R0 slider)
  p.R0 = [world.R0 * (sc.r0Factor ?? 1)];
  p.tt_R0 = [0];
  p.no_R0_changes = 1;
  p.S0 = start.S0;
  p.Rpop0 = start.Rpop0;
  p.I0 = start.I0;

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

/** A stepper over either implementation of the model: { step(n), state (Float64Array), idx, done() }.
 *  rng: a Xoshiro256Plus (stochastic; its current state carries on inside WebAssembly) or "deterministic". */
export function makeStepper(model, params, rng) {
  if (model.wasm) {
    const sim = model.wasm.create(params, { rng: rng === "deterministic" ? "deterministic" : new Uint8Array(rng.s.buffer.slice(0)) });
    return { step: (n) => sim.step(n, { reff: false }), get state() { return sim.state; }, idx: sim.layout, done: () => sim.dispose() };
  }
  const sim = new Sim(model.generator, params, rng === "deterministic" ? new DeterministicRandom() : new MontyRandom(rng));
  return { step: (n) => sim.step(n), get state() { return sim.state; }, idx: sim.idx, done: () => {} };
}

/**
 * Run one particle of a scenario. Returns weekly summaries (week w = days 7w+1 .. 7w+7; the last may be short):
 *   inc[w]     new infections in week w (all ages);  incU5[w] among under-fives
 *   byAge[a]   infections over the whole run by model age group;  under5 their sum below age 5 (the groups in `u5`);
 *              byYear[y] infections in year y. runScenario adds byAge5: byAge in five-year groups (0–4 merged)
 *   reff[k], susc[k], vacc[k]   at day 0 and at the end of every 4th week: effective reproduction number
 *              (src/reff.js, with the maternal protection the model applies to the state), effective susceptibility (susceptibles weighted by 1 - vaccine protection, as a share
 *              of the population) and the share of people in a vaccinated stratum
 *   first      n100: first day cumulative infections since the start reach 100; p1k, p100: first day on which
 *              the infections of the last 12 months (or since the start, in year 1) pass 0.1% and 1% of the starting
 *              population. Passing 1% in 12 months is what the site calls a large outbreak.
 *   total, population (at the start), R0
 */
export function runParticle(model, params, days, rng, u5 = [0]) {
  const sim = makeStepper(model, params, rng);
  const L = sim.idx;
  const nAge = params.n_age, nVacc = params.n_vacc, n3 = nAge * nVacc * params.n_risk;
  const prot = params.age_vaccination_beta_modifier, contact = params.contact_matrix, R0 = params.R0[0] * (params.R0_modifier ?? 1);
  const W = Math.ceil(days / 7), K = Math.floor(W / 4) + 1;
  const inc = new Float64Array(W), incU5 = new Float64Array(W), byAge = new Float64Array(nAge), byYear = new Float64Array(Math.ceil(days / YEAR));
  const reff = new Float64Array(K), susc = new Float64Array(K), vacc = new Float64Array(K);
  const first = { n100: null, p1k: null, p100: null };
  const N = new Float64Array(nAge);
  // the compartments by age, stratum and risk group at a snapshot, for the reproduction number with maternal protection
  const comp = { S: new Float64Array(n3), E: new Float64Array(n3), I: new Float64Array(n3), R: new Float64Array(n3), Is: new Float64Array(n3), Rc: new Float64Array(n3) };
  const ring = new Float64Array(YEAR); // daily infections of the last 12 months
  let cum = 0, last12 = 0;

  const snapshot = (k) => {
    const st = sim.state;
    N.fill(0);
    let pop = 0, sEff = 0, vac = 0;
    for (const [name, arr] of Object.entries(comp)) {
      const c = L[name];
      for (let e = 0; e < n3; e++) {
        const v = st[c.start + e];
        arr[e] = v;
        N[e % nAge] += v;
        pop += v;
        if (e >= nAge) vac += v;
        if (name === "S") sEff += v * (1 - prot[e]);
      }
    }
    // the protection infants get from their mothers' antibodies, as the model applies it to this state
    const maternal = maternalProtection(comp, params, nAge, nVacc);
    reff[k] = reproduction({ S: comp.S, N, prot, contact, nAge, nVacc, R0, maternal });
    susc[k] = pop > 0 ? sEff / pop : 0;
    vacc[k] = pop > 0 ? vac / pop : 0;
    return pop;
  };

  const population = snapshot(0);
  const nc = L.new_case.start;
  for (let d = 1; d <= days; d++) {
    sim.step(1);
    const st = sim.state;
    let today = 0;
    for (let e = 0; e < n3; e++) {
      const v = st[nc + e];
      today += v;
      byAge[e % nAge] += v;
    }
    // infections among under-fives: every model age group below 5, in every vaccination stratum
    let kids = 0;
    for (let j = 0; j < nVacc; j++) for (const a of u5) kids += st[nc + a + nAge * j];
    const w = Math.floor((d - 1) / 7);
    inc[w] += today;
    incU5[w] += kids;
    byYear[Math.floor((d - 1) / YEAR)] += today;
    cum += today;
    last12 += today - ring[d % YEAR];
    ring[d % YEAR] = today;
    if (first.n100 === null && cum >= 100) first.n100 = d;
    if (first.p1k === null && last12 >= 0.001 * population) first.p1k = d;
    if (first.p100 === null && last12 >= 0.01 * population) first.p100 = d;
    if (d % 28 === 0) snapshot(d / 28);
  }
  sim.done();
  let under5 = 0;
  for (const a of u5) under5 += byAge[a];
  return { inc, incU5, byAge, under5, byYear, reff, susc, vacc, first, total: cum, population, R0 };
}

// Seeded per-run streams: run r of any scenario uses the same seed, so scenarios are compared on common random numbers
// (same world, same introduced ages, same early draws) and their differences are less noisy.
export function runStream(seed, r) {
  return Xoshiro256Plus.fromSeed(seed * 100003 + r);
}

/** model: { generator, wasm? } (a bare generator also works) */
export function runScenario(model, base, inputs, sc, { seed = 1, from = 0, to = 1, deterministic = false, onRun } = {}) {
  const m = model.generator || model.wasm ? model : { generator: model };
  const out = [];
  const lower = ageLower(inputs.age_breaks), u5 = under5Groups(lower);
  for (let r = from; r < to; r++) {
    const wi = worldOfRun(inputs, sc, r);
    const world = inputs.worlds[wi];
    let res;
    if (deterministic) {
      res = runParticle(m, buildParams(base, inputs, world, sc, () => 0.5), sc.days, "deterministic", u5);
    } else {
      const rng = runStream(seed, r);
      res = runParticle(m, buildParams(base, inputs, world, sc, () => rng.random()), sc.days, rng, u5);
    }
    res.world = wi;
    res.R0fit = world.R0; // the fitted run's own R0 (res.R0 is the one the projection used, scaled by sc.r0Factor)
    res.byAge5 = toFiveYear(lower, res.byAge);
    out.push(res);
    onRun?.(r);
  }
  return out;
}
