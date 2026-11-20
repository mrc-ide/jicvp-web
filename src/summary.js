// Summaries of model runs, and quantities derived from the inputs without running the model. No dust2 import, so the
// pages can use these without bundling the model runtime (the runs themselves happen in the Web Workers).
export const YEAR = 365;
export const MONTH = 365 / 12;

// R's quantile(type = 7)
export function quantile(sorted, q) {
  const n = sorted.length;
  const h = (n - 1) * q, lo = Math.floor(h), hi = Math.ceil(h);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

// Never subtract medians: contrasts are taken within each run, then summarised.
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
