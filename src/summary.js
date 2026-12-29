// Summaries of model runs. No model import, so the pages can use these without bundling the model runtime (the runs
// themselves happen in the Web Workers).
// Never subtract medians: contrasts are taken within each run (same world, same random stream), then summarised.
export const YEAR = 365;
export const MONTH = 365 / 12;

/** The range of R0 (the basic reproduction number) the explorer's "how readily the disease spreads from now on" slider
 *  covers, by disease: the range we considered plausible before fitting. It is the central 95% of the prior the fit puts on
 *  R0 (measles 8 to 21, diphtheria 1.1 to 6.3, pertussis 3.4 to 24), rounded outward and widened. Every setting's own
 *  estimate (the weighted median of its fitted runs) lies inside. Single fitted runs spread wider: across the 13 settings
 *  they reach 2.0 to 49 for measles, 0.98 to 7.8 for diphtheria and 1.8 to 5.8 for pertussis, and for measles the middle
 *  95% of a setting's runs spans as much as 2.8 to 32. */
export const R0_RANGE = { measles: [6, 28], diphtheria: [0.9, 7.5], pertussis: [2, 35] };

/** first day a four-weekly series (reff, susc) reaches 1, interpolated between points; 0 if it starts at or above 1,
 *  null if it never does. The story, the briefs and the explorer all use this one rule. */
export function crossingDay(a, step = 28) {
  if (a[0] >= 1) return 0;
  for (let i = 1; i < a.length; i++) if (a[i] >= 1) return step * (i - 1 + (1 - a[i - 1]) / (a[i] - a[i - 1]));
  return null;
}
/** whole months in a number of days, at least 1 when the days are more than 0 */
export const monthsIn = (days) => (days > 0 ? Math.max(1, Math.round(days / MONTH)) : 0);

/** how the two groupings of the "what drives the range" table overlap: whether the most immune third of runs has a
 *  higher or a lower middle R0 than the least immune third (a gap under 15% is not worth a sentence) */
export function immunityR0Link(groups, r0 = "R\u2080") {
  const more = groups.find((g) => /^Most immune third/.test(g.label)), less = groups.find((g) => /^Least immune third/.test(g.label));
  if (!more || !less || !(more.R0med > 0) || !(less.R0med > 0)) return "";
  const f = (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)), gap = (more.R0med - less.R0med) / less.R0med;
  if (f(more.R0med) === f(less.R0med) || Math.abs(gap) < 0.15) return "";
  return gap > 0
    ? ` Here the runs with the most immunity today are mostly those with a higher ${r0} (middle value ${f(more.R0med)}, against ${f(less.R0med)} in the least immune third): where the disease spreads more readily, more people have already been infected. So the two groupings pull in opposite directions.`
    : ` Here the runs with the most immunity today are mostly those with a lower ${r0} (middle value ${f(more.R0med)}, against ${f(less.R0med)} in the least immune third), so the two groupings pick out much the same runs.`;
}

// R's quantile(type = 7)
export function quantile(sorted, q) {
  const n = sorted.length;
  if (!n) return NaN;
  const h = (n - 1) * q, lo = Math.floor(h), hi = Math.ceil(h);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

/** 2.5%, 25%, 50%, 75% and 97.5% points, and the mean */
export function quantiles(values) {
  const s = Float64Array.from(values).sort();
  let m = 0;
  for (const v of s) m += v;
  return { lo: quantile(s, 0.025), q1: quantile(s, 0.25), med: quantile(s, 0.5), q3: quantile(s, 0.75), hi: quantile(s, 0.975), mean: s.length ? m / s.length : NaN };
}

function seriesQ(runs, get) {
  const n = get(runs[0]).length;
  const out = { lo: [], q1: [], med: [], q3: [], hi: [] };
  for (let t = 0; t < n; t++) {
    const q = quantiles(runs.map((r) => get(r)[t]));
    for (const k of Object.keys(out)) out[k].push(q[k]);
  }
  return out;
}

/**
 * Summary of the runs of one scenario. Time series are quantiles across runs: weekly for infections (inc, incU5,
 * cum), every four weeks for reff, susc and vacc. Probabilities are shares of runs: p100[w] is the share that have
 * had a large outbreak (more than 1% of the starting population infected within 12 months) by the end of week w.
 */
export function summariseRuns(runs) {
  const W = runs[0].inc.length;
  const cumRuns = runs.map((r) => {
    const c = new Float64Array(W);
    let s = 0;
    for (let w = 0; w < W; w++) { s += r.inc[w]; c[w] = s; }
    return c;
  });
  const n = runs.length;
  // share of runs that have had a 12-month period with more than a share of the population infected, by each week
  // (runParticle records the first day that happens)
  const pBy = (key) => Array.from({ length: W }, (_, w) => runs.filter((r) => r.first[key] !== null && r.first[key] <= 7 * (w + 1)).length / n);
  const firstQ = (key) => {
    const d = runs.map((r) => r.first[key]).filter((v) => v !== null);
    return { share: d.length / n, ...(d.length ? quantiles(d) : {}) };
  };
  const nAge = runs[0].byAge.length, nYear = runs[0].byYear.length;
  const population = quantiles(runs.map((r) => r.population)).med;
  return {
    n, weeks: W, population,
    inc: seriesQ(runs, (r) => r.inc),
    incU5: seriesQ(runs, (r) => r.incU5),
    cum: seriesQ(cumRuns, (c) => c),
    reff: seriesQ(runs, (r) => r.reff),
    susc: seriesQ(runs, (r) => r.susc),
    vacc: seriesQ(runs, (r) => r.vacc),
    p1k: pBy("p1k"),
    p100: pBy("p100"),
    first: { n100: firstQ("n100"), p1k: firstQ("p1k"), p100: firstQ("p100") },
    reffStart: quantiles(runs.map((r) => r.reff[0])),
    pReffAbove1: runs.filter((r) => r.reff[0] > 1).length / n,
    total: quantiles(runs.map((r) => r.total)),
    per100k: quantiles(runs.map((r) => (1e5 * r.total) / r.population)),
    under5: quantiles(runs.map((r) => r.under5)),
    peak: quantiles(runs.map((r) => Math.max(...r.inc))),
    byAge: Array.from({ length: nAge }, (_, a) => quantiles(runs.map((r) => r.byAge[a]))),
    byAge5: runs[0].byAge5 ? runs[0].byAge5.map((_, a) => quantiles(runs.map((r) => r.byAge5[a]))) : undefined,
    byYear: Array.from({ length: nYear }, (_, y) => quantiles(runs.map((r) => r.byYear[y]))),
  };
}

/** paired contrast of a per-run quantity: f(a_i) - f(b_i), summarised; pAbove = share of runs where it is positive */
export function contrast(runsA, runsB, f = (r) => r.total) {
  const n = Math.min(runsA.length, runsB.length);
  const d = Array.from({ length: n }, (_, i) => f(runsA[i]) - f(runsB[i]));
  return { ...quantiles(d), pAbove: d.filter((v) => v > 0).length / n, pBelow: d.filter((v) => v < 0).length / n };
}

/** weighted quantiles of a world-level quantity across an inputs file's worlds */
export function worldQuantiles(worlds, f) {
  const s = worlds.map((w) => [f(w), w.w]).sort((a, b) => a[0] - b[0]);
  const tot = s.reduce((a, b) => a + b[1], 0);
  const at = (q) => { let acc = 0; for (const [v, w] of s) { acc += w; if (acc >= q * tot) return v; } return s.at(-1)[0]; };
  return { lo: at(0.025), q1: at(0.25), med: at(0.5), q3: at(0.75), hi: at(0.975), mean: s.reduce((a, b) => a + b[0] * b[1], 0) / tot };
}

/** "Starting immunity" options: the worlds a run may draw from. Each is a band of the weighted distribution of the
 *  effective reproduction number today (`reff`) across a setting's worlds: the same fitted runs, split by how much
 *  immunity they imply. Further option groups can be added here and read in worldSubset. */
export const IMMUNITY = { more: [0, 1 / 3], less: [2 / 3, 1] };

/** which third each world falls in: "more", "mid" or "less" immune, by the weighted split of `reff` described above.
 *  A world belongs to a band if the middle of its share of the weight, with worlds ordered by `reff`, falls inside it.
 *  This is the one place the split is made: worldSubset, the explorer's sensitivity groups and the story all read it. */
export function worldBands(worlds) {
  const order = worlds.map((_, i) => i).sort((a, b) => worlds[a].reff - worlds[b].reff);
  const tot = worlds.reduce((a, w) => a + w.w, 0);
  const out = new Array(worlds.length);
  let acc = 0;
  for (const i of order) {
    const mid = (acc + worlds[i].w / 2) / tot;
    acc += worlds[i].w;
    out[i] = Object.keys(IMMUNITY).find((k) => mid >= IMMUNITY[k][0] && mid < IMMUNITY[k][1]) ?? "mid";
  }
  return out;
}

/** indices of the worlds a scenario (or filter) `{ immunity }` allows, in their original order */
export function worldSubset(worlds, { immunity = null } = {}) {
  const all = worlds.map((_, i) => i);
  if (!IMMUNITY[immunity]) return all;
  const bands = worldBands(worlds);
  return all.filter((i) => bands[i] === immunity);
}

/**
 * Immunity today across the worlds of an inputs file (optionally the more- or less-immune third, see worldSubset):
 * the weighted mean age profile (shares of each age group who are unvaccinated and susceptible, vaccinated but still
 * susceptible, protected by vaccination only, or immune after infection), and the spread of the effective
 * reproduction number and effective susceptibility. Vaccine protection is each world's own (its fitted `params`
 * over the form asset `base`).
 */
export function immunityProfile(base, inputs, filter = {}) {
  const { n_age: nAge, n_vacc: nVacc } = inputs.dims;
  const worlds = worldSubset(inputs.worlds, filter).map((i) => inputs.worlds[i]);
  const tot = worlds.reduce((a, w) => a + w.w, 0);
  const rows = Array.from({ length: nAge }, (_, age) => ({ age, unvaccinated: 0, breakthrough: 0, vaccine: 0, infection: 0, infected: 0, eff_susc: 0, population: 0 }));
  for (const w of worlds) {
    const f = w.w / tot;
    const prot = w.params?.age_vaccination_beta_modifier ?? base.age_vaccination_beta_modifier;
    for (let i = 0; i < nAge; i++) {
      let n = 0, a = 0, b = 0, c = 0, d = 0, e = 0;
      for (let v = 0; v < nVacc; v++) {
        const k = i + nAge * v, S = w.S0[k];
        n += S + w.Rpop0[k] + (w.I0?.[k] ?? 0);
        if (v === 0) a += S; else { b += S * (1 - prot[k]); c += S * prot[k]; }
        d += w.Rpop0[k];
        e += w.I0?.[k] ?? 0;
      }
      const r = rows[i];
      r.population += f * n;
      if (n > 0) { r.unvaccinated += (f * a) / n; r.breakthrough += (f * b) / n; r.vaccine += (f * c) / n; r.infection += (f * d) / n; r.infected += (f * e) / n; r.eff_susc += (f * (a + b)) / n; }
    }
  }
  return {
    rows, n_worlds: worlds.length,
    population: worldQuantiles(worlds, (w) => w.population).med,
    reff: worldQuantiles(worlds, (w) => w.reff),
    pReffAbove1: worlds.filter((w) => w.reff > 1).reduce((a, w) => a + w.w, 0) / tot,
    susc: worldQuantiles(worlds, (w) => w.susc),
    infected: worldQuantiles(worlds, (w) => w.infected),
  };
}
