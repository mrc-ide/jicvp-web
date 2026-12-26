// Scenario explorer, non-DOM half: the scenario state and its URL form, the engine scenarios it implies, and the
// "view model" the page draws, built either from live runs or from the precomputed national results (which is why
// the default view appears at once, without running the model).
import { summariseRuns, contrast, quantiles, worldQuantiles, YEAR, MONTH, R0_RANGE } from "../summary.js";

export const CAMP_DAYS = 30;
export const RUNS = [16, 32, 64, 128];
export const AT = { yearly: "every year", start: "at the start", y2: "after a year" };
export const CAMP_AGES = {
  u5: { label: "Under 5", below: 5 },
  u15: { label: "Under 15", below: 15 },
  all: { label: "Everyone", below: Infinity },
};
export const CMP = { keep: "Routine immunisation maintained", stop: "Routine immunisation stopped" };
// "If the disease arrived today, how easily would it spread?": which of the fitted runs a scenario draws from. The same
// runs throughout, split by the reproduction number today (how readily the disease would spread now, given the immunity
// each run implies). "More easily" keeps the third in which it spreads most easily today, "less easily" the third in
// which it spreads least easily (imm "less" and "more" in the URL: the less and the more immune third).
export const IMMUNITY_OPTIONS = [
  ["", "Our best estimate"],
  ["less", "More easily"],
  ["more", "Less easily"],
];
export const IMMUNITY_LABEL = Object.fromEntries(IMMUNITY_OPTIONS.map(([v, l]) => [v || "all", l]));
export const COV_PRESETS = [
  { id: "stopped", label: "Stopped", f: (n) => Array(n).fill(0) },
  { id: "halved", label: "Halved", f: (n) => Array(n).fill(50) },
  { id: "maintained", label: "Maintained", f: (n) => Array(n).fill(100) },
  { id: "recovery", label: "Gradual recovery", f: (n) => Array.from({ length: n }, (_, y) => Math.min(100, 50 * y)) },
  { id: "catchup", label: "Catch-up after a year", f: (n) => Array.from({ length: n }, (_, y) => (y === 0 ? 0 : y === 1 ? 150 : 100)) },
];
export const POP_PRESETS = [10000, 100000, 1000000];

// the starting scenario: routine vaccination continues as now, compared with what stopping it would do
export const DEFAULTS = {
  c: "PSE", d: "measles", pop: null, gap: 0, imm: null, r0: null, on: 1,
  y: 5, cov: [100, 100, 100, 100, 100], intro: 10, at: "yearly", camp: null, cmp: "stop", n: 32,
};
/** the two one-click starting points: routine vaccination continues as now, and a campaign for under-fives next month
 *  (the explorer's own campaign controls: ages under 5, starting in month 1, reaching 80%) compared with routine alone */
export const STARTS = {
  continue: { label: "Routine vaccination continues as now", set: (y) => ({ cov: Array(y).fill(100), camp: null, cmp: "stop" }) },
  campaign: { label: "Campaign for under-fives next month", set: (y) => ({ cov: Array(y).fill(100), camp: { month: 1, cov: 80, ages: "u5" }, cmp: "keep" }) },
};
/** which starting point a state is, if either */
export function startKey(s) {
  const c = s.cov.every((v) => v === 100);
  if (c && !s.camp && s.cmp === "stop") return "continue";
  if (c && s.camp && s.camp.month === 1 && s.camp.cov === 80 && s.camp.ages === "u5" && s.cmp === "keep") return "campaign";
  return null;
}

/** state from URL parameters */
export function readState(p, meta, defaults = DEFAULTS) {
  const s = structuredClone(defaults);
  if (meta.countries.some((c) => c.iso === p.get("c"))) s.c = p.get("c");
  if (meta.diseases.some((d) => d.id === p.get("d"))) s.d = p.get("d");
  const pop = Math.round(+p.get("pop"));
  if (pop >= 1000 && pop <= 2e8) s.pop = pop;
  const gap = Math.round(+p.get("gap"));
  if (gap > 0 && gap <= 60) s.gap = gap;
  if (["more", "less"].includes(p.get("imm"))) s.imm = p.get("imm");
  // R0 from now on: null is the setting's own fitted estimate; a value is kept within the disease's slider range
  const r0 = +p.get("r0");
  if (p.get("r0") && Number.isFinite(r0) && r0 > 0) s.r0 = Math.min(R0_RANGE[s.d][1], Math.max(R0_RANGE[s.d][0], r0));
  if (p.get("on") === "0") s.on = 0;
  const y = +p.get("y");
  if (y >= 1 && y <= 5) s.y = y;
  // no cov in the link: the default (routine vaccination continues as now)
  const cov = (p.get("cov") ?? "").split(",").filter((v) => v !== "").map(Number);
  s.cov = Array.from({ length: s.y }, (_, i) => {
    const v = cov[Math.min(i, cov.length - 1)];
    return Number.isFinite(v) ? Math.min(200, Math.max(0, Math.round(v / 10) * 10)) : defaults.cov[0];
  });
  if (p.has("intro")) s.intro = Math.min(100, Math.max(0, Math.round(+p.get("intro") || 0)));
  if (AT[p.get("at")]) s.at = p.get("at");
  const camp = (p.get("camp") ?? "").split(":");
  if (camp.length === 3 && CAMP_AGES[camp[2]]) {
    s.camp = { month: Math.min(s.y * 12 - 1, Math.max(0, Math.round(+camp[0] || 0))), cov: Math.min(95, Math.max(10, Math.round((+camp[1] || 80) / 5) * 5)), ages: camp[2] };
  }
  if (CMP[p.get("cmp")]) s.cmp = p.get("cmp");
  if (RUNS.includes(+p.get("n"))) s.n = +p.get("n");
  return s;
}
export function urlState(s, defaults = DEFAULTS) {
  return [{
    c: s.c, d: s.d, pop: s.pop, gap: s.gap || null, imm: s.imm, r0: s.r0, on: s.on ? null : 0, y: s.y, cov: s.cov, intro: s.intro, at: s.at,
    camp: s.camp ? `${s.camp.month}:${s.camp.cov}:${s.camp.ages}` : null, cmp: s.cmp, n: s.n,
  }, { ...defaults, on: null, gap: null, cov: Array(s.y).fill(defaults.cov[0]) }];
}

// ------------------------------------------------------------------ engine scenarios
export function seeds(s) {
  if (s.intro <= 0) return [];
  if (s.at === "yearly") return Array.from({ length: s.y }, (_, y) => ({ day: y * YEAR, n: s.intro }));
  if (s.at === "y2") return s.y > 1 ? [{ day: YEAR, n: s.intro }] : [];
  return [{ day: 0, n: s.intro }];
}
/** The setting's own fitted estimate of R0: the weighted median over its fitted runs (what the slider starts at). */
export const r0Estimate = (inputs) => worldQuantiles(inputs.worlds, (w) => w.R0).med;
/** The factor every fitted run's R0 is multiplied by for the projection: chosen R0 over the estimate; exactly 1 at the estimate. */
export const r0Factor = (s, estimate) => (s.r0 == null ? 1 : s.r0 / estimate);
// `f` is left out of the scenario at 1, so the default scenarios are exactly what they were
const common = (s, f = 1) => ({ days: s.y * YEAR, seeds: seeds(s), immunity: s.imm, population: s.pop, gap: s.gap / 100, ongoing: !!s.on, ...(f !== 1 ? { r0Factor: f } : {}) });
export function scenario(s, f = 1) {
  return {
    ...common(s, f), coverage: s.cov.map((c) => c / 100),
    campaign: s.camp && s.camp.month * MONTH < s.y * YEAR
      ? { day: Math.round(s.camp.month * MONTH), duration: CAMP_DAYS, coverage: s.camp.cov / 100, below: CAMP_AGES[s.camp.ages].below }
      : null,
  };
}
export function comparison(s, f = 1) {
  return { ...common(s, f), coverage: Array(s.y).fill(s.cmp === "keep" ? 1 : 0), campaign: null };
}
/** the precomputed scenario this state is, if any: "keep" | "half" | "stop" */
export function precomputedKey(s, pre) {
  if (!pre || s.pop || s.gap || s.imm != null || s.r0 != null || !s.on || s.camp) return null;
  if (s.y !== pre.years || s.at !== "yearly" || s.intro !== pre.introduced[0].n) return null;
  const u = [...new Set(s.cov)];
  if (u.length !== 1) return null;
  return { 0: "stop", 50: "half", 100: "keep" }[u[0]] ?? null;
}
export function describeCov(cov) {
  const u = [...new Set(cov)];
  if (u.length === 1) return u[0] === 0 ? "routine immunisation stopped" : u[0] === 100 ? "routine immunisation maintained" : `routine immunisation at ${u[0]}% of its latest coverage`;
  return `routine immunisation at ${cov.map((c) => `${c}%`).join(", then ")} of its latest coverage`;
}

// ------------------------------------------------------------------ view model
const monthly = (p, years) => Array.from({ length: years * 12 + 1 }, (_, m) => (m === 0 ? 0 : p[Math.min(p.length - 1, Math.max(0, Math.round((m * YEAR) / 12 / 7) - 1))]));
const neg = (q) => (q ? { lo: -q.hi, q1: q.q3 == null ? undefined : -q.q3, med: -q.med, q3: q.q1 == null ? undefined : -q.q1, hi: -q.lo } : q);
const zero = { lo: 0, q1: 0, med: 0, q3: 0, hi: 0 };

// What drives the spread: the runs split by what each one assumes. How transmissible the disease is (R0) is
// continuous across the fitted runs, so those groups are thirds of the runs. The immunity groups are the same thirds of
// the fitted worlds that the "Starting immunity" control offers (weighted, by the reproduction number today, which
// reflects how much immunity a world starts with): a run belongs to the group its world belongs to, `band[i]`.
// Both groupings are by the fitted values (each run's own fitted R0 and R today), so the groups and their labels do not
// move when the R0 slider scales the projection; the columns of the table are the scenario's results.
function thirds(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return [at(1 / 3), at(2 / 3)];
}
function sensitivity(R0, reff, band, totS, totC, outS) {
  const n = R0.length;
  const idx = Array.from({ length: n }, (_, i) => i);
  const groups = [];
  const add = (label, f) => {
    const ii = idx.filter(f);
    if (ii.length < 3) return;
    groups.push({
      label, n: ii.length, R0med: quantiles(ii.map((i) => R0[i])).med,
      scn: quantiles(ii.map((i) => totS[i])).med, cmp: quantiles(ii.map((i) => totC[i])).med,
      diff: quantiles(ii.map((i) => totS[i] - totC[i])).med,
      pOut: outS ? ii.filter((i) => outS[i]).length / ii.length : null,
    });
  };
  const r1 = (v) => (v >= 10 ? Math.round(v) : +v.toFixed(1));
  if (new Set(R0).size > 2) {
    const [lo, hi] = thirds(R0);
    add(`Lowest third of fitted R₀ (under ${r1(lo)})`, (i) => R0[i] < lo);
    add(`Highest third of fitted R₀ (${r1(hi)} or over)`, (i) => R0[i] >= hi);
  }
  if (reff && band && new Set(reff).size > 2) {
    const range = (k) => { const v = idx.filter((i) => band[i] === k).map((i) => reff[i]); return v.length ? [Math.min(...v), Math.max(...v)] : [0, 0]; };
    add(`Most immune third (fitted R today ${range("more")[1].toFixed(2)} or lower)`, (i) => band[i] === "more");
    add(`Least immune third (fitted R today ${range("less")[0].toFixed(2)} or higher)`, (i) => band[i] === "less");
  }
  return groups;
}

/** from live runs (possibly a partial set: only runs present in both scenarios are used) */
export function vmFromRuns(s, scnAll, cmpAll, final, bands = null, ages = null, f = 1) {
  const idx = scnAll.map((r, i) => (r && cmpAll[i] ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 2) return null;
  const scn = idx.map((i) => scnAll[i]), cmp = idx.map((i) => cmpAll[i]);
  const S = summariseRuns(scn), C = summariseRuns(cmp);
  const side = (Q, runs) => ({
    inc: Q.inc, incU5: Q.incU5, reff: Q.reff, susc: Q.susc, vacc: Q.vacc, total: Q.total, per100k: Q.per100k, under5: Q.under5,
    byYear: Q.byYear, byAge: Q.byAge, byAge5: Q.byAge5, pOut: monthly(Q.p100, s.y), pAny: monthly(Q.p1k, s.y), first: Q.first.p100,
    sample: runs.slice(0, 12).map((r) => r.inc),
  });
  const lastDay = s.y * YEAR;
  return {
    source: "live", final, n: idx.length, ages, years: s.y, population: S.population,
    scn: side(S, scn), cmp: side(C, cmp),
    diff: {
      total: contrast(scn, cmp), under5: contrast(scn, cmp, (r) => r.under5),
      byYear: S.byYear.map((_, y) => contrast(scn, cmp, (r) => r.byYear[y])),
    },
    r0Factor: f,
    // R today is linear in R0 at a fixed state, so the fitted value is the scenario's divided by the factor (f = 1 at the estimate)
    now: { reff: S.reffStart, pReffAbove1: S.pReffAbove1 },
    sens: sensitivity(scn.map((r) => r.R0fit), scn.map((r) => r.reff[0] / f), bands ? scn.map((r) => bands[r.world]) : null, scn.map((r) => r.total), cmp.map((r) => r.total), scn.map((r) => r.first.p100 !== null && r.first.p100 <= lastDay)),
  };
}

/** from the precomputed national results: scenario `key` against comparison `cmpKey` */
export function vmFromPrecomputed(s, D, key, cmpKey, years, runs) {
  const side = (k) => {
    const Q = D.scenarios[k];
    return {
      inc: Q.inc, incU5: Q.incU5, reff: Q.reff, susc: Q.susc, vacc: Q.vacc, total: Q.total, per100k: Q.per100k, under5: Q.under5,
      byYear: Q.byYear, byAge: Q.byAge, byAge5: Q.byAge5, pOut: Q.p100.monthly, pAny: Q.p1k.monthly, first: Q.first.p100, sample: D.sample[k],
    };
  };
  let diff;
  if (key === cmpKey) diff = { total: { ...zero, pAbove: 0, pBelow: 0 }, under5: zero, byYear: Array.from({ length: years }, () => zero) };
  else {
    const direct = D.contrasts[`${key}_vs_${cmpKey}`], rev = D.contrasts[`${cmpKey}_vs_${key}`];
    const ct = direct ?? { total: neg(rev.total), pMore: null, under5: neg(rev.under5), byYear: rev.byYear.map(neg) };
    const tS = D.runs.total[key], tC = D.runs.total[cmpKey];
    const pAbove = tS.filter((v, i) => v > tC[i]).length / tS.length, pBelow = tS.filter((v, i) => v < tC[i]).length / tS.length;
    diff = { total: { ...ct.total, pAbove, pBelow }, under5: ct.under5, byYear: ct.byYear };
  }
  const lastDay = years * YEAR;
  return {
    source: "precomputed", final: true, n: runs, ages: D.ages, years, population: D.population,
    scn: side(key), cmp: side(cmpKey), diff,
    r0Factor: 1,
    now: { reff: D.now.reff, pReffAbove1: D.now.pReffAbove1 },
    sens: sensitivity(D.runs.R0, D.runs.reff, D.runs.band, D.runs.total[key], D.runs.total[cmpKey], D.runs.p100day[key].map((d) => d !== null && d <= lastDay)),
  };
}
