// The story's words. assemble() gathers one setting and disease from the same data files the explorer reads, and
// storyText() turns them into the sentences on the page. Every number comes from those files or from PAPER below;
// every comparison is worked out from the setting's own numbers, and a sentence whose condition fails is left out.
// No DOM here, so tests/story_text.mjs can print the sentences for every setting and disease.
import { ageWords, under5Groups, weightedShare } from "../ages.js";
import { int, pct, MINUS } from "../common.js";
import { R0_RANGE } from "../summary.js";

// Counts from the serosurvey review (sero_review paper, main.tex; line numbers as of the version read).
export const PAPER = {
  surveys: 429, countries: 114, records: 8213, // Findings, line 45; Results, line 119
  bySurvey: { measles: [324, 106], diphtheria: [82, 57], pertussis: [57, 45] }, // surveys and countries, line 119
  bank: { measles: 3000, diphtheria: 2000, pertussis: 2000 }, // simulated histories per country, line 97
  bankFrom: 1970, // each history stored by single year of age from 1970, line 97
  take: { med: 0.81, lo: 0.53, hi: 0.98, below: 53, of: 72, assumed: 0.85 }, // first measles dose, line 45
  report: { med: 0.125, lo: 0.024, hi: 0.585, low: 0.051, lowLo: 0.018, lowHi: 0.194, from: 2000, to: 2019 }, // line 45
};

export const CRISIS_EXCLUDE = ["GBR"]; // the benchmark, shown apart from the settings in crisis
const PROSE_NAME = { GBR: "the United Kingdom", COD: "the Democratic Republic of the Congo" };
export const SHORT_NAME = { COD: "DR Congo", GBR: "United Kingdom" };
export const prose = (r) => PROSE_NAME[r.iso] ?? r.name;
const VACCINE = {
  measles: { dose: "a first dose of measles vaccine", key: "MCV1", second: "MCV2", secondWords: "second dose" },
  diphtheria: { dose: "a first dose of the diphtheria, tetanus and pertussis vaccine", key: "DTPCV1", second: "DTPCV3", secondWords: "third dose" },
  pertussis: { dose: "a first dose of the diphtheria, tetanus and pertussis vaccine", key: "DTPCV1", second: "DTPCV3", secondWords: "third dose" },
};
export const vaccineOf = (d) => VACCINE[d];

// ------------------------------------------------------------------ number words
/** n significant figures, en-GB grouping: sig(530500) = "530,000" */
export function sig(v, n = 2) {
  if (v == null || Number.isNaN(v)) return "–";
  if (v === 0) return "0";
  const a = Math.abs(v), p = 10 ** (Math.floor(Math.log10(a)) - n + 1);
  const r = Math.round(a / p) * p;
  const s = r.toLocaleString("en-GB", { maximumFractionDigits: Math.max(0, -Math.floor(Math.log10(p))) });
  return (v < 0 ? MINUS : "") + s;
}
const FRACTIONS = [[1, 20], [1, 10], [1, 8], [1, 7], [1, 6], [1, 5], [1, 4], [3, 10], [1, 3], [2, 5], [1, 2], [3, 5], [2, 3], [7, 10], [3, 4], [4, 5], [9, 10]];
/** a share of runs as a plain frequency: about(0.255) = "about 1 in 4" */
export function about(p) {
  if (p <= 0) return "none";
  if (p >= 1) return "all";
  if (p >= 0.95) return "nearly all";
  if (p < 0.035) return "fewer than 1 in 20";
  const [a, b] = FRACTIONS.reduce((best, f) => (Math.abs(f[0] / f[1] - p) < Math.abs(best[0] / best[1] - p) ? f : best));
  return a === 1 && b === 2 ? "about half" : `about ${a} in ${b}`;
}
const NUMBER = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen"];
export const numWord = (n) => NUMBER[n] ?? String(n);
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const list = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
/** a share of people: one decimal below 10%, whole numbers above (as the briefs and the explorer write it) */
export const pc1 = (v) => pct(v, v < 0.0995 ? 1 : 0);
export const r2 = (v) => (v == null ? "–" : v.toFixed(2));
export const r1 = (v) => (v == null ? "–" : Number.isInteger(v) || v >= 9.95 ? String(Math.round(v)) : v.toFixed(1));
export const yrs = (days) => (days / 365).toFixed(1);
/** a middle arrival month in words: "under a month", "1 month", "11 months" */
export const monthWord = (v) => (v == null ? null : v < 1 ? "under a month" : `${Math.round(v)} ${Math.round(v) === 1 ? "month" : "months"}`);
/** The R0 sweep saturates: with R0 held at nearly every value thought plausible, a large outbreak comes in at least
 *  95% of runs. The chance then says nothing, and what the sweep can still show is how soon the outbreak arrives. */
export const sweepFlat = (sw) => !!sw && sw.keep.chance.filter((v) => v >= 0.95).length >= 5;
/** how much of the plausible R0 range is saturated, in words (it never claims more than the numbers show) */
export function sweepSaturated(sw) {
  const below = sw.keep.chance.filter((v) => v < 0.95).length;
  return below === 0 ? "at every R0 thought plausible here"
    : below === 1 ? "at every R0 thought plausible here apart from the lowest"
      : `at every R0 thought plausible here apart from the lowest ${numWord(below)}`;
}
/** the three futures in one sentence: "in 1 of the 200 runs if ..., in 3 if ... and in 5 if ..." */
export const threeFutures = (a, b, c, n) => `${Math.round(a * n)} of the ${n} runs if routine immunisation is maintained, in ${Math.round(b * n)} if it is halved and in ${Math.round(c * n)} if it stops`;
export const ofRuns = (p, n) => `${Math.round(p * n)} of ${n}`;
export const plural = (k, word) => `${k} ${word}${k === 1 ? "" : "s"}`;
export const median = (a) => { const s = [...a].sort((x, y) => x - y), i = (s.length - 1) / 2; return (s[Math.floor(i)] + s[Math.ceil(i)]) / 2; };
export const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };

// ------------------------------------------------------------------ the data for one setting and disease
/** likely: a large outbreak within five years in at least half of runs with routine immunisation maintained */
export const likely = (r) => r.pOutbreak.keep.at(-1) >= 0.5;

/** the runs grouped by the third their fitted run falls in (summary.js worldBands, stored per run by precompute) */
export const IMM_BANDS = [
  { key: "more", label: "Most immune third", narrowLabel: "Most immune" },
  { key: "mid", label: "Middle third", narrowLabel: "Middle" },
  { key: "less", label: "Least immune third", narrowLabel: "Least immune" },
];
function byImmunity(runs) {
  return IMM_BANDS.map((b) => {
    const idx = runs.band.map((k, i) => (k === b.key ? i : -1)).filter((i) => i >= 0);
    const days = (k) => idx.map((i) => runs.p100day[k][i]).filter((d) => d != null);
    const reff = idx.map((i) => runs.reff[i]);
    return { ...b, n: idx.length, reff: [Math.min(...reff), Math.max(...reff)], stop: days("stop"), half: days("half"), keep: days("keep") };
  });
}

/** files: { c: precomputed country file, ctx: context file, ov: overview, meta, worlds, sweep } */
export function assemble(iso, disease, files) {
  const { c, ctx, ov, meta, worlds, sweep } = files;
  const m = c.diseases[disease];
  const rows = ov.rows.filter((r) => r.disease === disease);
  const label = meta.diseases.find((d) => d.id === disease)?.label ?? cap(disease);
  return {
    iso, disease, c, ctx, ov, meta, worlds, m, rows, label, dis: label.toLowerCase(),
    row: rows.find((r) => r.iso === iso),
    crisis: rows.filter((r) => !CRISIS_EXCLUDE.includes(r.iso)),
    all: ov.rows.filter((r) => r.iso === iso),
    set: (i = iso) => worlds?.settings?.[`${i}_${disease}`],
    sw: sweep?.rows?.find((r) => r.iso === iso && r.disease === disease) ?? null,
    sweep, byImm: byImmunity(m.runs), place: prose({ iso, name: c.name }), name: c.name,
  };
}

// ------------------------------------------------------------------ the sentences
const k5 = (r) => r.pOutbreak.keep.at(-1), s5 = (r) => r.pOutbreak.stop.at(-1);
const lowHigh = (rows, f) => { const s = [...rows].sort((a, b) => f(a) - f(b)); return [s[0], s.at(-1)]; };

export function storyText(D) {
  const { m, row, rows, crisis, ctx, place, dis, disease, c } = D;
  const n = D.ov.runs, S = m.scenarios, P = m.now.profile, A = m.ages;
  const T = {};
  const isUK = D.iso === "GBR";

  // ---- 1. the question
  const nk = crisis.filter((r) => k5(r) >= 0.5).length, ns = crisis.filter((r) => s5(r) >= 0.5).length;
  // "all 12" rather than "twelve of the 12", which reads as a mistake
  const ofCrisis = (k) => (k === crisis.length ? `all ${crisis.length}` : `${numWord(k)} of the ${crisis.length}`);
  T["grid-sum"] = `With routine immunisation maintained, a large ${dis} outbreak within five years is likely (it comes in at least half of model runs) in ${ofCrisis(nk)} settings in crisis; if routine immunisation stops, in ${ofCrisis(ns)}.`;
  T["chosen-sum"] = `${cap(place)}: a large ${dis} outbreak within five years comes in ${pct(k5(row))} of model runs if routine immunisation is maintained, and in ${pct(s5(row))} if it stops.`;

  // ---- 2. coverage and cases over time
  const V = VACCINE[disease], cov = ctx.coverage[V.key];
  const known = cov.year.map((y, i) => [y, cov.coverage[i]]).filter(([, v]) => v != null);
  const [lastY, lastV] = known.at(-1);
  const prev = known.filter(([y]) => y < lastY && y >= lastY - 10);
  const avg = prev.length ? Math.round(prev.reduce((a, [, v]) => a + v, 0) / prev.length) : null;
  const minK = known.filter(([y]) => y >= lastY - 10).reduce((b, k) => (k[1] < b[1] ? k : b));
  T["cov-text"] = (avg == null ? "" : `Reported coverage of ${V.dose} averaged ${avg}% from ${prev[0][0]} to ${prev.at(-1)[0]}; in ${lastY} it ${lastV < avg ? "fell to" : lastV > avg ? "rose to" : "was also"} ${lastV}%.`)
    + (minK[1] < lastV ? ` The lowest year in the last ten was ${minK[0]}, at ${minK[1]}%.` : "");
  const cs = ctx.cases[disease], rep = cs.year.map((y, i) => [y, cs.cases[i]]).filter(([, v]) => v != null);
  if (!rep.length) T["cases-text"] = `No ${dis} cases from ${place} appear in the WHO case reports.`;
  else {
    const top = rep.reduce((b, k) => (k[1] > b[1] ? k : b));
    const [ly, lv] = rep.at(-1);
    const casesW = (v) => `${int(v)} ${v === 1 ? "case" : "cases"}`;
    T["cases-text"] = top[1] <= 0 ? `Every year with a report, from ${rep[0][0]} to ${ly}, shows no ${dis} cases.`
      : `The most ${dis} cases reported in one year was ${int(top[1])}, in ${top[0]}. `
      + (ly === top[0] ? `That is also the latest year with a report.` : `The latest year with a report is ${ly}, with ${casesW(lv)}.`);
  }

  // ---- 3a. coverage against protection: children aged 2 to 4 today
  const kids = A.map((a, i) => i).filter((i) => A[i] >= 2 && A[i] <= 4);
  const pop = P.map((q) => q.population);
  const vac = weightedShare(P.map((q) => q.vaccine), pop, kids);
  const repCov = m.coverage[0];
  T["prot-text"] = `In ${m.coverage_year}, ${pct(repCov)} of children in ${place} were reported to have had ${V.dose}. In the fitted model, ${pct(vac)} of children aged 2 to 4 are protected by vaccination today.`;
  const gap = Math.round(100 * vac) - Math.round(100 * repCov);
  T["prot-why"] = gap < -2 ? "Fewer children are protected than the reported coverage suggests."
    : gap > 2 ? "Here more children are protected than the latest figure suggests: the model follows each birth year through its own years of vaccination, not the latest year alone."
      : "Here the two are close.";
  T["prot-more"] = disease === "measles"
    ? `Across the ${PAPER.take.of} countries with a measles serosurvey, blood samples show a first dose protects about ${Math.round(100 * PAPER.take.med)} in 100 children who receive it, and fewer than ${Math.round(100 * PAPER.take.assumed)} in 100 in ${PAPER.take.below} of them.`
    : `Protection from the ${dis} vaccine also fades in the years after vaccination, which the model includes.`;
  T.vac = vac;

  // ---- 3b. reported cases are a fraction of infections
  const R = PAPER.report;
  T["rep-text"] = `Across countries, reported cases captured about ${about(R.med).replace("about ", "")} measles infections from ${R.from} to ${R.to} (${pct(R.med, 1)}; 95% credible interval, the range that holds the true value with 95% probability, ${pct(R.lo, 1)} to ${pct(R.hi, 1)}), and ${about(R.low)} in low-income and lower-middle-income countries (${pct(R.low, 1)}).`;
  T["rep-dis"] = disease === "measles"
    ? "So case counts cannot say how many people have had measles, or how many are still at risk."
    : `For ${dis}, most infections are carriage without symptoms or illness too mild to reach a clinic, so the share reported is far smaller than for measles. Case counts cannot say how many people are immune.`;

  // ---- 3c. R0 differs and is uncertain
  const [r0a, r0b] = R0_RANGE[disease];
  const r0 = D.set()?.R0 ?? m.R0;
  const rR = rows.filter((r) => D.set(r.iso)?.R0);
  const [r0lo, r0hi] = lowHigh(rR, (r) => D.set(r.iso).R0.med);
  T["r0-text"] = `For ${dis}, the range thought plausible before fitting runs from ${r1(r0a)} to ${r1(r0b)}. After fitting, R0 in ${place} is ${r1(r0.med)} in the middle fitted run, with 95% of fitted runs between ${r1(r0.lo)} and ${r1(r0.hi)}.`;
  T["r0-across"] = rR.length > 1 ? `Across the ${rR.length} settings, the middle value runs from ${r1(D.set(r0lo.iso).R0.med)} in ${prose(r0lo)} to ${r1(D.set(r0hi.iso).R0.med)} in ${prose(r0hi)}.` : "";

  // ---- 4. what we did
  const [ns2, nc2] = PAPER.bySurvey[disease];
  T["work-dis"] = `For ${dis}: ${int(ns2)} serosurveys in ${nc2} countries, and ${int(PAPER.bank[disease])} simulated histories for each country.`;
  T["work-own"] = m.fitted
    ? `${cap(place)} has ${dis} serosurveys of its own, so its fit is tied to blood samples taken there.`
    : `${cap(place)} has no ${dis} serosurvey of its own, so its fit borrows from countries that do, which widens the range.`;
  T["work-runs"] = `From the fit we keep ${n} fitted runs for each setting and disease, and run each forward ${plural(c.years, "year")} under each future, with ${c.introduced?.[0]?.n ?? 10} infections brought in from outside each year.`;

  // ---- 5a. immunity by age today
  const u5 = under5Groups(A);
  T["susc-text"] = `${cap(pc1(m.now.susc.med))} of people in ${place} can be infected with ${dis} today in the middle fitted run (95% of fitted runs between ${pc1(m.now.susc.lo)} and ${pc1(m.now.susc.hi)}).`;
  const eff = P.map((q) => q.eff_susc);
  // babies under one are left out: their share is shown before the protection they get from their mothers
  const kids14 = u5.filter((i) => A[i] >= 1), older = A.map((a, i) => i).filter((i) => !u5.includes(i));
  const u5s = weightedShare(eff, pop, kids14), rest = weightedShare(eff, pop, older);
  const maxI = older.reduce((b, i) => (eff[i] > eff[b] ? i : b), older[0]);
  T["susc-age"] = `Among children aged 1 to 4, ${pct(u5s)} can be infected${Math.round(100 * u5s) > Math.round(100 * rest) ? `, against ${pct(rest)} of everyone aged 5 and over` : Math.round(100 * u5s) < Math.round(100 * rest) ? `, fewer than among everyone aged 5 and over (${pct(rest)})` : ", the same share as among everyone aged 5 and over"}. From age 5 up, the group with the highest share is ${ageWords(A, maxI)}, at ${pct(eff[maxI])}.`;

  // ---- 5b. R today
  const now = m.now;
  const [lowR, highR] = lowHigh(rows, (r) => r.reff.med);
  T["reff-text"] = `R today in ${place} is ${r2(now.reff.med)} in the middle fitted run (95% of fitted runs between ${r2(now.reff.lo)} and ${r2(now.reff.hi)}), `
    + (now.pReffAbove1 <= 0 ? `below 1 in every fitted run.` : now.pReffAbove1 >= 1 ? `above 1 in every fitted run.` : `above 1 in ${pct(now.pReffAbove1)} of fitted runs.`);
  T["reff-across"] = `Across the ${rows.length} settings, R today in the middle fitted run ranges from ${r2(lowR.reff.med)} in ${prose(lowR)} to ${r2(highR.reff.med)} in ${prose(highR)}.`
    + (now.reff.med < 1 && likely(row) && r2(Math.max(...S.keep.reff.med)) > r2(now.reff.med)
      ? ` R today below 1 is not the end of the story: with routine immunisation maintained, R in the middle run rises to ${r2(Math.max(...S.keep.reff.med))} within five years, and a large outbreak comes in ${pct(k5(row))} of runs.` : "");

  // ---- 6a. three futures
  const p = (k, y) => S[k].p100.byYear[y - 1];
  T["fut-text"] = `Within five years, a large outbreak comes in ${threeFutures(p("keep", 5), p("half", 5), p("stop", 5), n)}.`;
  T["fut-y1"] = `By the end of the first year, it has come in ${threeFutures(p("keep", 1), p("half", 1), p("stop", 1), n)}.`;

  // ---- 6b. when it arrives
  const when = (sc, word) => {
    const f = S[sc].first.p100;
    if (!f || f.share <= 0) return `If routine immunisation ${word}, no run has a large outbreak within five years.`;
    const k = Math.round(f.share * n);
    const head = `If routine immunisation ${word}, ${k >= n ? "every run has" : `${k} of ${n} runs ${k === 1 ? "has" : "have"}`} a large outbreak within five years`;
    if (k === 1) return `${head}, after ${yrs(f.med)} years.`;
    return `${head}; in the middle of those it arrives after ${yrs(f.med)} years${k >= 20 ? ` (95% of them between ${yrs(f.lo)} and ${yrs(f.hi)})` : ""}.`;
  };
  T["when-stop"] = when("stop", "stops");
  T["when-keep"] = when("keep", "is maintained");
  T["when-sample"] = `The thin lines are ${m.sample.stop.length} single runs of each future: each is one way the next five years could go, and none follows the middle line.`;

  // ---- 7. three diseases
  const all = D.all;
  const d3 = D.meta.diseases.map((d) => ({ ...d, r: all.find((r) => r.disease === d.id) })).filter((d) => d.r);
  T["dis-text"] = `With routine immunisation maintained, a large outbreak within five years comes in ${list(d3.map((d) => `${pct(k5(d.r))} of runs for ${d.label.toLowerCase()}`))}. If it stops: ${list(d3.map((d) => `${pct(s5(d.r))}`))}.`;
  const top3 = [...d3].sort((a, b) => k5(b.r) - k5(a.r));
  T["dis-top"] = k5(top3[0].r) > k5(top3[1].r) ? `${cap(top3[0].label.toLowerCase())} is the most likely of the three to break out in ${place} while routine immunisation continues.` : "";
  const pert = D.ov.rows.filter((r) => r.disease === "pertussis");
  T["dis-pert"] = pert.length && pert.every((r) => k5(r) >= 0.95)
    ? `For pertussis, a large outbreak comes in at least 95% of runs in every one of the ${pert.length} settings, even with routine immunisation maintained.` : "";

  // ---- 8a. spread across the fitted runs
  const G = D.byImm, gMore = G[0], gLess = G[2];
  T["spread-text"] = `Each of the ${n} runs starts from one fitted run, and the fitted runs differ in how immune people are today. Split into thirds by R today, the least immune third has R today from ${r2(gLess.reff[0])} to ${r2(gLess.reff[1])}, the most immune third from ${r2(gMore.reff[0])} to ${r2(gMore.reff[1])}.`;
  const ofThird = (g) => (g.stop.length === g.n ? `all ${g.n}` : `${g.stop.length} of the ${g.n}`);
  const mL = gLess.stop.length ? median(gLess.stop) : null, mM = gMore.stop.length ? median(gMore.stop) : null;
  // "the less immune, the sooner" only when the three thirds are in order and the gap is at least a tenth
  const mMid = G[1].stop.length ? median(G[1].stop) : null;
  const ordered = mL != null && mM != null && mMid != null && mL <= mMid && mMid <= mM && mM - mL >= 0.1 * mM;
  T["spread-when"] = mL != null && mM != null && yrs(mL) !== yrs(mM)
    ? `If routine immunisation stops, ${ofThird(gLess)} runs in the least immune third have a large outbreak and ${ofThird(gMore)} in the most immune third; in the middle of those, it arrives after ${yrs(mL)} years and ${yrs(mM)} years.`
      + (!ordered ? "" : gLess.stop.length / gLess.n > gMore.stop.length / gMore.n ? " The less immune the starting point, the sooner and more often it comes."
        : gLess.stop.length / gLess.n === gMore.stop.length / gMore.n ? " The less immune the starting point, the sooner it comes." : "")
    : mL == null && mM == null ? "If routine immunisation stops, no run in either third has a large outbreak within five years." : "";
  const none = gMore.n - gMore.stop.length;
  T["spread-none"] = none <= 0 ? "" : none === gMore.n
    ? `In the most immune third, none of the ${gMore.n} runs has a large outbreak within five years, even if routine immunisation stops.`
    : `In the most immune third, ${none} of ${gMore.n} runs have no large outbreak within five years, even if routine immunisation stops.`;

  // ---- 8b. R0 sweep
  const sw = D.sw;
  if (sw && sweepFlat(sw)) {
    // the chance is pinned at 100% across almost the whole range, so the sentences give the arrival months the chart
    // now plots, not chances that do not move
    const i0 = sw.at_estimate, K = sw.keep.chance, St = sw.stop.chance, M = sw.keep.month;
    const est = monthWord(M[i0]), first = monthWord(M[0]), last = monthWord(M.at(-1));
    T["sweep-text"] = `With R0 at its estimate for ${place} (${r1(sw.estimate)}), a large outbreak within five years comes in ${pct(K[i0])} of runs with routine immunisation maintained and ${pct(St[i0])} if it stops`
      + (est ? `; in the middle of the runs that have one it arrives after ${est}` : "") + ". "
      + `A large outbreak comes in at least 95% of runs ${sweepSaturated(sw)}, so what changes with R0 is how soon it arrives: `
      + `${last} at the highest R0 thought plausible (${r1(sw.r0.at(-1))}), and at the lowest (${r1(sw.r0[0])}) `
      + (first ? `${first}, in the ${pct(K[0])} of runs that have one.` : `no run has one at all.`);
    const m = M.filter((v) => v != null);
    T["sweep-up"] = m.every((v, i) => i === 0 || v <= m[i - 1]) ? "The faster the disease spreads, the sooner the outbreak." : "";
  } else if (sw) {
    const i0 = sw.at_estimate, K = sw.keep.chance, St = sw.stop.chance;
    const up = (a) => a.every((v, i) => i === 0 || v >= a[i - 1]);
    T["sweep-text"] = `With R0 at its estimate for ${place} (${r1(sw.estimate)}), a large outbreak within five years comes in ${pct(K[i0])} of runs with routine immunisation maintained and ${pct(St[i0])} if it stops. At the lowest R0 thought plausible (${r1(sw.r0[0])}), ${pct(K[0])} and ${pct(St[0])}; at the highest (${r1(sw.r0.at(-1))}), ${pct(K.at(-1))} and ${pct(St.at(-1))}.`;
    T["sweep-up"] = up(K) && up(St) && K.at(-1) > K[0] ? "The faster the disease spreads, the more likely the outbreak." : "";
  } else { T["sweep-text"] = ""; T["sweep-up"] = ""; }

  // ---- 9. into the tool
  T["tool-lead"] = `Open the scenario explorer at ${place}, ${dis}, with the best estimate as the starting point.`;
  T.uk = isUK && disease === "measles";
  return T;
}
