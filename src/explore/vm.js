// Scenario explorer, non-DOM half: the scenario state and its URL form, the engine scenarios it implies, and the
// "view model" the page draws, built either from live runs or from the precomputed national results (which is why
// the default view appears at once, without running the model).
import { summariseRuns, contrast, quantiles, YEAR, MONTH } from "../summary.js";

export const CAMP_DAYS = 30;
export const RUNS = [16, 32, 64, 128];
export const AT = { yearly: "every year", start: "at the start", y2: "after a year" };
export const CAMP_AGES = {
  u5: { label: "Under 5", ages: [0] },
  u15: { label: "Under 15", ages: [0, 1, 2] },
  all: { label: "Everyone", ages: Array.from({ length: 17 }, (_, i) => i) },
};
export const CMP = { keep: "Routine immunisation maintained", stop: "Routine immunisation stopped" };
export const ACCURACY = {
  0.5: "Coverage over-reported (twice as many children missed)",
  1: "Coverage as reported",
  2: "Coverage under-recorded (half as many children missed)",
};
export const COV_PRESETS = [
  { id: "stopped", label: "Stopped", f: (n) => Array(n).fill(0) },
  { id: "halved", label: "Halved", f: (n) => Array(n).fill(50) },
  { id: "maintained", label: "Maintained", f: (n) => Array(n).fill(100) },
  { id: "recovery", label: "Gradual recovery", f: (n) => Array.from({ length: n }, (_, y) => Math.min(100, 50 * y)) },
  { id: "catchup", label: "Catch-up after a year", f: (n) => Array.from({ length: n }, (_, y) => (y === 0 ? 0 : y === 1 ? 150 : 100)) },
];
export const POP_PRESETS = [10000, 100000, 1000000];

export const DEFAULTS = {
  c: "PSE", d: "measles", pop: null, gap: 0, r0: null, acc: null, on: 1,
  y: 5, cov: [0, 0, 0, 0, 0], intro: 10, at: "yearly", camp: null, cmp: "keep", n: 32,
};

/** state from URL parameters; `r0s` maps disease -> R0 values that have reconstructed worlds */
export function readState(p, meta, r0s, defaults = DEFAULTS) {
  const s = structuredClone(defaults);
  if (meta.countries.some((c) => c.iso === p.get("c"))) s.c = p.get("c");
  if (meta.diseases.some((d) => d.id === p.get("d"))) s.d = p.get("d");
  const pop = Math.round(+p.get("pop"));
  if (pop >= 1000 && pop <= 2e8) s.pop = pop;
  const gap = Math.round(+p.get("gap"));
  if (gap > 0 && gap <= 60) s.gap = gap;
  if ((r0s[s.d] ?? []).includes(+p.get("r0"))) s.r0 = +p.get("r0");
  if (ACCURACY[+p.get("acc")]) s.acc = +p.get("acc");
  if (p.get("on") === "0") s.on = 0;
  const y = +p.get("y");
  if (y >= 1 && y <= 5) s.y = y;
  const cov = (p.get("cov") ?? "").split(",").filter((v) => v !== "").map(Number);
  s.cov = Array.from({ length: s.y }, (_, i) => {
    const v = cov[Math.min(i, cov.length - 1)];
    return Number.isFinite(v) ? Math.min(200, Math.max(0, Math.round(v / 10) * 10)) : 0;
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
    c: s.c, d: s.d, pop: s.pop, gap: s.gap || null, r0: s.r0, acc: s.acc, on: s.on ? null : 0, y: s.y, cov: s.cov, intro: s.intro, at: s.at,
    camp: s.camp ? `${s.camp.month}:${s.camp.cov}:${s.camp.ages}` : null, cmp: s.cmp, n: s.n,
  }, { ...defaults, on: null, gap: null, cov: Array(s.y).fill(0) }];
}

// ------------------------------------------------------------------ engine scenarios
export function seeds(s) {
  if (s.intro <= 0) return [];
  if (s.at === "yearly") return Array.from({ length: s.y }, (_, y) => ({ day: y * YEAR, n: s.intro }));
  if (s.at === "y2") return s.y > 1 ? [{ day: YEAR, n: s.intro }] : [];
  return [{ day: 0, n: s.intro }];
}
const common = (s) => ({ days: s.y * YEAR, seeds: seeds(s), R0: s.r0, accuracy: s.acc, population: s.pop, gap: s.gap / 100, ongoing: !!s.on });
export function scenario(s) {
  return {
    ...common(s), coverage: s.cov.map((c) => c / 100),
    campaign: s.camp && s.camp.month * MONTH < s.y * YEAR
      ? { day: Math.round(s.camp.month * MONTH), duration: CAMP_DAYS, coverage: s.camp.cov / 100, ages: CAMP_AGES[s.camp.ages].ages }
      : null,
  };
}
export function comparison(s) {
  return { ...common(s), coverage: Array(s.y).fill(s.cmp === "keep" ? 1 : 0), campaign: null };
}
/** the precomputed scenario this state is, if any: "keep" | "half" | "stop" */
export function precomputedKey(s, pre) {
  if (!pre || s.pop || s.gap || s.r0 != null || s.acc != null || !s.on || s.camp) return null;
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

function sensitivity(R0, accuracy, totS, totC, outS) {
  const n = R0.length;
  const idx = Array.from({ length: n }, (_, i) => i);
  const r0s = [...new Set(R0)].sort((a, b) => a - b);
  const groups = [];
  const add = (label, f) => {
    const ii = idx.filter(f);
    if (ii.length < 3) return;
    groups.push({
      label, n: ii.length,
      scn: quantiles(ii.map((i) => totS[i])).med, cmp: quantiles(ii.map((i) => totC[i])).med,
      diff: quantiles(ii.map((i) => totS[i] - totC[i])).med,
      pOut: outS ? ii.filter((i) => outS[i]).length / ii.length : null,
    });
  };
  if (r0s.length > 1) {
    const lo = r0s.slice(0, Math.ceil(r0s.length / 3)), hi = r0s.slice(-Math.ceil(r0s.length / 3));
    add(`Lower R₀ (${lo[0]}${lo.length > 1 ? `–${lo.at(-1)}` : ""})`, (i) => lo.includes(R0[i]) && !hi.includes(R0[i]));
    add(`Higher R₀ (${hi[0]}${hi.length > 1 ? `–${hi.at(-1)}` : ""})`, (i) => hi.includes(R0[i]) && !lo.includes(R0[i]));
  }
  if (new Set(accuracy).size > 1) {
    add("Fewer children missed than coverage data say", (i) => accuracy[i] > 1);
    add("Coverage data taken at face value", (i) => accuracy[i] === 1);
    add("More children missed than coverage data say", (i) => accuracy[i] < 1);
  }
  return groups;
}

/** from live runs (possibly a partial set: only runs present in both scenarios are used) */
export function vmFromRuns(s, scnAll, cmpAll, final) {
  const idx = scnAll.map((r, i) => (r && cmpAll[i] ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 2) return null;
  const scn = idx.map((i) => scnAll[i]), cmp = idx.map((i) => cmpAll[i]);
  const S = summariseRuns(scn), C = summariseRuns(cmp);
  const side = (Q, runs) => ({
    inc: Q.inc, incU5: Q.incU5, reff: Q.reff, susc: Q.susc, vacc: Q.vacc, total: Q.total, per100k: Q.per100k, under5: Q.under5,
    byYear: Q.byYear, byAge: Q.byAge, pOut: monthly(Q.p100, s.y), pAny: monthly(Q.p1k, s.y), first: Q.first.p100,
    sample: runs.slice(0, 12).map((r) => r.inc),
  });
  const lastDay = s.y * YEAR;
  return {
    source: "live", final, n: idx.length, years: s.y, population: S.population,
    scn: side(S, scn), cmp: side(C, cmp),
    diff: {
      total: contrast(scn, cmp), under5: contrast(scn, cmp, (r) => r.byAge[0]),
      byYear: S.byYear.map((_, y) => contrast(scn, cmp, (r) => r.byYear[y])),
    },
    now: { reff: S.reffStart, pReffAbove1: S.pReffAbove1 },
    sens: sensitivity(scn.map((r) => r.R0), scn.map((r) => r.accuracy), scn.map((r) => r.total), cmp.map((r) => r.total), scn.map((r) => r.first.p100 !== null && r.first.p100 <= lastDay)),
  };
}

/** from the precomputed national results: scenario `key` against comparison `cmpKey` */
export function vmFromPrecomputed(s, D, key, cmpKey, years, runs) {
  const side = (k) => {
    const Q = D.scenarios[k];
    return {
      inc: Q.inc, incU5: Q.incU5, reff: Q.reff, susc: Q.susc, vacc: Q.vacc, total: Q.total, per100k: Q.per100k, under5: Q.under5,
      byYear: Q.byYear, byAge: Q.byAge, pOut: Q.p100.monthly, pAny: Q.p1k.monthly, first: Q.first.p100, sample: D.sample[k],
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
    source: "precomputed", final: true, n: runs, years, population: D.population,
    scn: side(key), cmp: side(cmpKey), diff,
    now: { reff: D.now.reff, pReffAbove1: D.now.pReffAbove1 },
    sens: sensitivity(D.runs.R0, D.runs.accuracy, D.runs.total[key], D.runs.total[cmpKey], D.runs.p100day[key].map((d) => d !== null && d <= lastDay)),
  };
}
