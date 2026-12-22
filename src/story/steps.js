// The story's steps. storyState(step, D) returns a declarative description of the sticky figure for that step:
// { title, legend, read, caption, table, layer, draw(el) }. D holds the loaded data (see loadStoryData). Numbers in the
// step text come from facts(D), so nothing quoted on the page is typed in by hand (the HTML only carries no-JS
// fallbacks). The story follows measles in Palestine; steps 3 and 8 set it beside the other settings.
//
// Rules the charts follow (notes/v2_brief.md): ranges before single numbers, the "middle run" where one figure is
// needed, bands for half and 95% of runs, single runs wherever a line could be mistaken for a forecast.
import { ageLabels, ageWords as ageWordsOf, fiveYearGroups, under5Groups, weightedShare } from "../ages.js";
import { compact, int, pct, nice, MINUS, loadCountry, loadContext, loadOverview, loadMeta, loadWorlds } from "../common.js";
import { drawChart, tipHTML, css } from "../charts.js";
import { crossingDay, monthsIn } from "../summary.js";
import { drawBarChart, drawRowChart, tipRows } from "./bars.js";

export const ISO = "PSE";
export const DISEASE = "measles";
const SHORT_NAME = { COD: "DR Congo" };
const NARROW_NAME = { COD: "DR Congo", PNG: "Papua N. Guinea" };
const PROSE_NAME = { GBR: "the United Kingdom", COD: "the Democratic Republic of the Congo" };
const prose = (r) => PROSE_NAME[r.iso] ?? r.name;

// the three futures, named as the explorer names them
const SC = {
  keep: { label: "Routine immunisation maintained", short: "Maintained", color: "--sc-baseline" },
  half: { label: "Routine immunisation halved", short: "Halved", color: "--sc-custom", dash: "6 4" },
  stop: { label: "Routine immunisation stopped", short: "Stopped", color: "--sc-disruption" },
};
const legendLine = (k, label = SC[k].label) => ({ label, color: SC[k].color, kind: SC[k].dash ? "dash" : "line" });

// Groups of setting, from the precomputed runs, defined by one thing only: whether a large outbreak within five years
// comes in at least half of runs while routine immunisation continues as now ("likely") or in fewer than half
// ("unlikely"). Settings where it is likely are split by whether measles circulates today (reported at 2 or more cases
// per million in the latest year). Groups are never described by R today: their ranges of R today overlap. A group
// with no settings is left out of the text and the charts.
const KINDS = ["gap", "recurring", "protected"];
const KIND = {
  gap: { reff: "Large outbreak likely within five years with routine immunisation as now; not circulating today", reffNarrow: "Outbreak likely, not circulating", table: "Large outbreak likely within five years; measles not circulating today" },
  recurring: { reff: "Large outbreak likely within five years with routine immunisation as now", reffNarrow: "Outbreak likely in 5 years", table: "Large outbreak likely within five years" },
  protected: { reff: "Large outbreak unlikely within five years with routine immunisation as now", reffNarrow: "Outbreak unlikely in 5 years", table: "Large outbreak unlikely within five years" },
};
const kindOf = (r, set) => (r.pOutbreak.keep.at(-1) < 0.5 ? "protected" : (set ? set.circulating_now : r.reff.med < 1.2) ? "recurring" : "gap");

export async function loadStoryData() {
  const [pse, ctx, ov, meta, worlds] = await Promise.all([
    loadCountry(ISO), loadContext(ISO), loadOverview(), loadMeta(), loadWorlds().catch(() => null),
  ]);
  const D = { pse, ctx, ov, meta, worlds, m: pse.diseases[DISEASE] };
  D.rows = ov.rows.filter((r) => r.disease === DISEASE).map((r) => ({ ...r, kind: kindOf(r, worlds?.settings?.[`${r.iso}_${DISEASE}`]) }));
  D.byImm = byImmunity(D.m.runs);
  D.f = facts(D);
  return D;
}

// ------------------------------------------------------------------ number words for prose
/** n significant figures, en-GB grouping: sig(530500) = "530,000" */
export function sig(v, n = 2) {
  if (v == null || Number.isNaN(v)) return "–";
  if (v === 0) return "0";
  const a = Math.abs(v), p = 10 ** (Math.floor(Math.log10(a)) - n + 1);
  const r = Math.round(a / p) * p;
  const s = r.toLocaleString("en-GB", { maximumFractionDigits: Math.max(0, -Math.floor(Math.log10(p))) });
  return (v < 0 ? MINUS : "") + s;
}
/** p significant figures, millions in words: words(1125000) = "1.1 million", words(484500) = "480,000" */
export function words(v, p = 2) {
  const a = Math.abs(v);
  if (a >= 999500) return `${(v < 0 ? MINUS : "")}${(+(a / 1e6).toPrecision(p)).toLocaleString("en-GB")} million`;
  return sig(v, p);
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
const numWord = (n) => NUMBER[n] ?? String(n);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
// a share of people: one decimal below 10%, whole numbers above (as the briefs and the explorer write it)
const pc1 = (v) => pct(v, v < 0.0995 ? 1 : 0);
const r2 = (v) => (v == null ? "–" : v.toFixed(2));
const yrs = (days) => (days / 365).toFixed(1);
const mths = monthsIn;
const ofRuns = (p, n) => `${Math.round(p * n)} of ${n}`;
const median = (a) => { const s = [...a].sort((x, y) => x - y), i = (s.length - 1) / 2; return (s[Math.floor(i)] + s[Math.ceil(i)]) / 2; };
const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
const weekX = (w) => (7 * w + 3.5) / 365; // week w covers days 7w+1..7w+7; plotted at its middle, in years
const snapX = (i) => (28 * i) / 365; // reff / susc / vacc series: every 4 weeks from day 0
const ribbon = () => parseFloat(css("--ribbon-alpha")) || 0.16;
const narrowEl = (el) => el.clientWidth < 560;

function xYears(end, el, label = "Time from the start") {
  const narrow = narrowEl(el);
  return {
    start: 0, end, count: end <= 2 ? 5 : 6, label: narrow ? "" : label,
    format: (v) => {
      const mth = Math.round(v * 12);
      if (Math.abs(v * 12 - mth) > 1e-6) return "";
      if (mth === 0) return "0";
      if (mth % 12 === 0) return narrow ? `${mth / 12}y` : `${mth / 12} yr`;
      return narrow ? `${mth}m` : `${mth} mo`;
    },
  };
}
const crossing = crossingDay;
/** a large outbreak, as the precomputed results define it: more than 1% of people infected within any 12 months */
function hasLargeOutbreak(weekly, threshold) {
  let sum = 0;
  for (let w = 0; w < weekly.length; w++) {
    sum += weekly[w] - (w >= 52 ? weekly[w - 52] : 0);
    if (sum > threshold) return true;
  }
  return false;
}
/** share of runs with a large outbreak by each month; the year ends carry the by-year figures quoted in the text */
const chance = (sc) => sc.p100.monthly.map((p, mth) => (mth > 0 && mth % 12 === 0 ? sc.p100.byYear[mth / 12 - 1] ?? p : p));

// ------------------------------------------------------------------ the runs, grouped by how immune their fitted run is
// Each run drew one fitted run (a "world"), with its own reproduction number R. The runs are grouped by
// the third their world falls in, the same weighted thirds the explorer's "Starting immunity" control offers (worldBands
// in summary.js, stored per run by precompute): lowest R first (the disease spreads least easily today), highest last.
const IMM_BANDS = [
  { key: "more", label: "At the more immune end", narrowLabel: "More immune" },
  { key: "mid", label: "In the middle", narrowLabel: "Middle" },
  { key: "less", label: "At the less immune end", narrowLabel: "Less immune" },
];
function byImmunity(runs) {
  return IMM_BANDS.map((b) => {
    const idx = runs.band.map((k, i) => (k === b.key ? i : -1)).filter((i) => i >= 0);
    const days = (k) => idx.map((i) => runs.p100day[k][i]).filter((d) => d != null);
    const reff = idx.map((i) => runs.reff[i]);
    return { ...b, n: idx.length, reff: [Math.min(...reff), Math.max(...reff)], stop: days("stop"), half: days("half"), keep: days("keep") };
  });
}

// ------------------------------------------------------------------ facts used in the step text
export function facts(D) {
  const { m, ctx, pse, worlds, rows, meta } = D;
  const S = m.scenarios, now = m.now, n = pse.runs, R = m.runs;
  const cov = ctx.coverage.MCV1;
  const lastI = cov.year.length - 1;
  const prev10 = cov.coverage.slice(Math.max(0, lastI - 10), lastI);
  const cases = ctx.cases.measles;
  let maxI = 0;
  cases.cases.forEach((c, i) => { if ((c ?? -1) > (cases.cases[maxI] ?? -1)) maxI = i; });
  const P = now.profile;
  // the model's age groups (single years under five, then five-year groups), by their lower bounds
  const A = m.ages, u5 = under5Groups(A), pop = P.map((q) => q.population);
  const ageWords = (i) => ageWordsOf(A, i);
  const among = (from, to) => A.map((a, i) => i).filter((i) => A[i] >= from && A[i] < to);
  const adultMax = among(25, Infinity).reduce((b, i) => (P[i].eff_susc > P[b].eff_susc ? i : b), among(25, Infinity)[0]); // highest among those aged 25 and over
  const ageMin = among(5, 25).reduce((b, i) => (P[i].eff_susc < P[b].eff_susc ? i : b), among(5, 25)[0]); // lowest among those aged 5 to 24
  const set = (iso) => worlds?.settings?.[`${iso}_${DISEASE}`];
  const belowOne = (v) => (r2(v) === "1.00" ? v.toFixed(3) : r2(v));

  // the 13 settings
  const kind = (k) => rows.filter((r) => r.kind === k).sort((a, b) => a.name.localeCompare(b.name));
  const byR = [...rows].sort((a, b) => b.reff.med - a.reff.med), top = byR[0];
  const keep5 = (k) => kind(k).map((r) => r.pOutbreak.keep.at(-1));
  // settings with a similar R today can fall in different groups: the likely-group setting with the lowest R today
  // against the unlikely-group setting with the highest, and how R in the middle run moves with routine maintained
  const likely = [...kind("recurring"), ...kind("gap")].sort((a, b) => a.reff.med - b.reff.med)[0];
  const unlikely = [...kind("protected")].sort((a, b) => b.reff.med - a.reff.med)[0];
  const plural = (k, word) => `${k} ${word}${k === 1 ? "" : "s"}`;
  const overlap = likely && unlikely && unlikely.reff.med > likely.reff.med && likely.reffKeep && unlikely.reffKeep;
  const span = (a, f) => (a.length ? (f(Math.min(...a)) === f(Math.max(...a)) ? f(a[0]) : `${f(Math.min(...a))} to ${f(Math.max(...a))}`) : "–");
  const firstYear = kind("gap").filter((r) => r.pOutbreak.keep[0] >= 0.99);
  const others = kind("protected").filter((r) => r.iso !== ISO);
  const o2 = others.map((r) => r.pOutbreak.stop[1]), o2k = Math.max(0, ...others.map((r) => r.pOutbreak.keep[1]));
  // the example in step 8: the setting where a large outbreak is likely that has the most extra infections if routine
  // immunisation stops
  const ex = [...kind("recurring"), ...kind("gap")].sort((a, b) => b.extra.med - a.extra.med)[0];
  const uk = rows.find((r) => r.iso === "GBR");

  // Palestine
  const i12 = Math.round(365 / 28);
  const cross = { lo: crossing(S.stop.reff.hi), med: crossing(S.stop.reff.med), hi: crossing(S.stop.reff.lo) };
  const delay = R.p100day.stop.map((d, i) => (d == null || R.p100day.half[i] == null ? null : R.p100day.half[i] - d)).filter((d) => d != null);
  const big = 0.01 * m.population;
  const sample = m.sample.stop, peakWeek = sample.map((r) => r.indexOf(Math.max(...r)));
  const keepBig = m.sample.keep.filter((r) => hasLargeOutbreak(r, big)).length;
  const u5share = R.under5.stop.map((v, i) => v / R.total.stop[i]);
  const G = D.byImm, gMore = G[0], gLess = G[2];
  const p = (k, y) => S[k].p100.byYear[y - 1];
  const keepCross = crossing(S.keep.reff.med);
  const o1 = Math.max(0, ...others.map((r) => r.pOutbreak.stop[0]));

  const covDecade = Math.round(prev10.reduce((a, b) => a + b, 0) / prev10.length);
  return {
    "n-settings": String(meta.countries.length),
    "n-settings-word": cap(numWord(meta.countries.length)),
    "n-diseases": String(meta.diseases.length),
    "n-runs": String(n),
    "n-intro": String(pse.introduced?.[0]?.n ?? 10),
    "n-years": String(pse.years),
    "big-n": sig(big, 2),
    "cov-now": pct(m.coverage[0]),
    "cov-year": String(m.coverage_year),
    // 1. before the crisis
    "cov-decade": `${covDecade}%`,
    // the verb compares the figures as shown, so the sentence never says "fell to" the same rounded figure
    "cov-last-verb": cov.coverage[lastI] < covDecade ? "fell to" : cov.coverage[lastI] > covDecade ? "rose to" : "was also",
    "cov-decade-from": String(cov.year[Math.max(0, lastI - 10)]),
    "cov-decade-to": String(cov.year[lastI - 1]),
    "cov-last": `${cov.coverage[lastI]}%`,
    "cov-last-year": String(cov.year[lastI]),
    "cases-max": int(cases.cases[maxI]),
    "cases-max-year": String(cases.year[maxI]),
    "reporting": pct(now.implied_reporting?.med), "reporting-lo": pct(now.implied_reporting?.lo), "reporting-hi": pct(now.implied_reporting?.hi),
    // 2. who is immune today
    "susc-now": pc1(now.susc.med), "susc-lo": pc1(now.susc.lo), "susc-hi": pc1(now.susc.hi),
    "susc-u5": pct(weightedShare(P.map((q) => q.eff_susc), pop, u5)), "susc-adult": pct(P[adultMax].eff_susc), "susc-adult-age": ageWords(adultMax),
    "susc-min": pc1(P[ageMin].eff_susc), "susc-min-age": ageWords(ageMin),
    "n-worlds": String(set(ISO)?.n_worlds ?? "many"),
    "r0-lo": String(Math.round(m.R0.lo)), "r0-hi": String(Math.round(m.R0.hi)), "r0-med": String(Math.round(m.R0.med)),
    "survey-case": m.fitted
      ? `${pse.name} has serosurveys of its own for measles, so the fit is tied down by blood samples taken here.`
      : `${pse.name} has no serosurvey of its own for measles, so the fit borrows from countries that do, which widens the range.`,
    // 3. R today across the settings
    "reff-now": r2(now.reff.med), "reff-lo": r2(now.reff.lo), "reff-hi": r2(now.reff.hi),
    "kinds-text": [
      kind("recurring").length ? `In ${list(kind("recurring").map(prose))} a large outbreak within five years is likely even while routine immunisation continues as now: it comes in ${span(keep5("recurring"), pct)} of runs.` : "",
      kind("gap").length ? `In ${list(kind("gap").map(prose))} measles is not circulating today, but a large outbreak within five years is likely even while routine immunisation continues as now: it comes in ${span(keep5("gap"), pct)} of runs.` : "",
      kind("protected").length ? `In ${list(kind("protected").map(prose))} a large outbreak within five years is unlikely while routine immunisation continues as now: it comes in ${span(keep5("protected"), pct)} of runs.` : "",
      overlap ? (() => {
        const ky = likely.reffKeep.indexOf(Math.max(...likely.reffKeep));
        return `Settings with a similar R today can fall in different groups because R moves differently${likely.coverage[0] < unlikely.coverage[0] ? `: where fewer children are vaccinated, children who can be infected build up faster (first-dose coverage is ${pct(likely.coverage[0])} in ${prose(likely)} and ${pct(unlikely.coverage[0])} in ${prose(unlikely)})` : ""}. With routine immunisation as now, R in the middle run rises from ${r2(likely.reff.med)} today to ${r2(likely.reffKeep[ky])} after ${plural(ky + 1, "year")} in ${prose(likely)}, but reaches only ${r2(Math.max(...unlikely.reffKeep))} in five years in ${prose(unlikely)}, which starts at ${r2(unlikely.reff.med)}.`;
      })() : "",
    ].filter(Boolean).join(" "),
    "top-text": `R today is highest in ${prose(top)}: ${r2(top.reff.med)} in the middle run (95% of runs between ${r2(top.reff.lo)} and ${r2(top.reff.hi)})`
      + (set(top.iso)?.circulating_now === false
        ? `, where measles ${set(top.iso).last_circulating != null ? `last circulated in ${set(top.iso).last_circulating}` : "is not circulating"}. An outbreak there is waiting for a spark.`
        : "."),
    // "below 1 in every run" only when it is, with the highest run's value so it never sits beside an upper end of 1.00
    "reff-below": now.pReffAbove1 <= 0
      ? `below 1 in every run (the highest is ${belowOne(Math.max(...m.runs.reff))})`
      : `above 1 in ${about(now.pReffAbove1)} runs`,
    "reff-span": `from ${r2(byR.at(-1).reff.med)} in ${prose(byR.at(-1))} to ${r2(top.reff.med)} in ${prose(top)}`,
    // 4. the gap opens
    "susc-12-stop": pct(S.stop.susc.med[i12]), "susc-12-lo": pct(S.stop.susc.lo[i12]), "susc-12-hi": pct(S.stop.susc.hi[i12]),
    "cross": (cross.med == null ? "In the middle run it rises but does not pass 1"
      : cross.med === 0 ? "In the middle run it is above 1 from the start"
        : `It passes 1 after about ${plural(mths(cross.med), "month")} in the middle run`)
      + (now.pReffAbove1 > 0 ? `; in ${about(now.pReffAbove1)} runs it is above 1 from the start.`
        : cross.lo && cross.hi ? ` (between ${mths(cross.lo)} and ${mths(cross.hi)} months across runs).` : "."),
    "cross-short": cross.med ? `passes 1 after about ${plural(mths(cross.med), "month")} in the middle run` : cross.med === 0 ? "is above 1 from the start in the middle run" : "does not pass 1 in the middle run",
    "keep-reff": keepCross == null
      ? `It stays below 1 in the middle run (${r2(S.keep.reff.med.at(-1))} after five years)${Math.max(...S.keep.reff.hi) >= 1 ? ", but passes 1 in some runs." : `, and the top of the range that holds 95% of runs stays below 1 too (${belowOne(Math.max(...S.keep.reff.hi))} at most).`}`
      : `It still passes 1 in the middle run, but only after about ${keepCross < 730 ? plural(mths(keepCross), "month") : `${yrs(keepCross)} years`}.`,
    // 5. how soon
    "y1-stop": p("stop", 1) <= 0 ? "no run has a large outbreak: enough immunity remains" : `${p("stop", 1) < 0.1 ? "only " : ""}${ofRuns(p("stop", 1), n)} runs have a large outbreak`,
    "y2-stop": about(p("stop", 2)), "y2-stop-n": ofRuns(p("stop", 2), n),
    "y3-stop": about(p("stop", 3)), "y3-stop-n": ofRuns(p("stop", 3), n),
    "arrive-where": S.stop.first.p100.share >= 1 ? "The outbreak has arrived" : "Where it happens, the outbreak has arrived",
    "arrive-med": `${yrs(S.stop.first.p100.med)} years`, "arrive-lo": yrs(S.stop.first.p100.lo), "arrive-hi": yrs(S.stop.first.p100.hi),
    "delay-half": plural(mths(median(delay)), "month"),
    "delay-n": String(delay.length),
    "y5-half": p("half", 5) >= 1 ? "every run still has" : `${ofRuns(p("half", 5), n)} runs still have`,
    "y5-keep-text": p("keep", 5) <= 0 ? "no run has one within five years"
      : `${about(p("keep", 5))} runs do (${ofRuns(p("keep", 5), n)})`,
    "keep-none-text": p("keep", 5) <= 0
      ? `no run has a large outbreak in the five years.`
      : `${ofRuns(1 - p("keep", 5), n)} runs have no large outbreak in the five years. In the rest, one still comes.`,
    // 6. single futures
    "peak-lo": sig(S.stop.peak.lo, 2), "peak-hi": sig(S.stop.peak.hi, 2), "mid-peak": sig(Math.max(...S.stop.inc.med), 2),
    "n-sample": String(sample.length),
    "peak-first": String(Math.round(weekX(Math.min(...peakWeek)) * 12)), "peak-last": String(Math.round(weekX(Math.max(...peakWeek)) * 12)),
    "keep-sample": `${keepBig} of these ${m.sample.keep.length}`,
    // 7. who is infected
    "u5-stop": sig(S.stop.under5.med, 2), "u5-stop-lo": sig(S.stop.under5.lo, 2), "u5-stop-hi": sig(S.stop.under5.hi, 2),
    "u5-keep": sig(S.keep.under5.med, 2), "u5-keep-lo": sig(S.keep.under5.lo, 2), "u5-keep-hi": sig(S.keep.under5.hi, 2),
    "u5-pop": about(u5.reduce((a, i) => a + pop[i], 0) / pop.reduce((a, b) => a + b, 0)).replace("about ", ""),
    "u5-share": about(median(u5share)),
    // 8. the other settings
    "first-year-text": [...kind("recurring"), ...kind("gap")].length
      ? `${cap(list([...kind("recurring"), ...kind("gap")].sort((a, b) => a.name.localeCompare(b.name)).map(prose)))} ${[...kind("recurring"), ...kind("gap")].length === 1 ? "has" : "have"} less time: there a large outbreak within five years is likely even while routine immunisation continues as now.`
      : "Every setting is in the same position: a large outbreak within five years is unlikely while routine immunisation continues as now.",
    "recurring-y5": span([...keep5("recurring"), ...keep5("gap")], (v) => pct(v)),
    "ex-name": ex ? prose(ex) : "–",
    "ex-extra": ex ? words(ex.extra.med) : "–", "ex-extra-lo": ex ? words(ex.extra.lo) : "–", "ex-extra-hi": ex ? words(ex.extra.hi) : "–",
    "ex-u5": ex ? words(ex.extraU5.med) : "–", "ex-u5-lo": ex ? words(ex.extraU5.lo) : "–", "ex-u5-hi": ex ? words(ex.extraU5.hi) : "–",
    "others": cap(list(others.map(prose))), "others-verb": others.length === 1 ? "is" : "are",
    "others-y1": o1 <= 0 ? "no run" : `up to ${pct(o1)} of runs`,
    "others-y2": span(o2, (v) => pct(v)),
    "others-y2-keep": o2k <= 0 ? "zero" : `at most ${pct(o2k)}`,
    // 9. what drives the range
    "imm-early": yrs(median(gLess.stop)), "imm-late": `${yrs(median(gMore.stop))} years`,
    "imm-y2-less": `${gLess.stop.filter((d) => d <= 730).length} of the ${gLess.n} runs`,
    "imm-y2-more": `${gMore.stop.filter((d) => d <= 730).length} of the ${gMore.n}`,
    "reff-third-less": r2(gLess.reff[0]), "reff-third-more": r2(gMore.reff[1]),
    // how it works
    "uk-reff": uk ? r2(uk.reff.med) : "–", "uk-reff-lo": uk ? r2(uk.reff.lo) : "–", "uk-reff-hi": uk ? r2(uk.reff.hi) : "–",
    "uk-old": uk?.shiny ? nice(uk.shiny.reff, 1) : "–",
  };
}

/** how many of the drawn sample runs have a large outbreak with routine immunisation maintained */
const keepBigSample = (m) => { const k = m.sample.keep.filter((r) => hasLargeOutbreak(r, 0.01 * m.population)).length; return `${k} of the ${m.sample.keep.length} ${k === 1 ? "has" : "have"}`; };

// ------------------------------------------------------------------ the steps
export const STEPS = ["history", "immunity", "reff", "drift", "chance", "futures", "ages", "settings", "explore"];

export function storyState(step, D) {
  const { m, pse, ctx, rows, f } = D;
  const S = m.scenarios, n = pse.runs;
  const place = pse.name;
  switch (step) {
    // ---------------------------------------------------------------- 1. before the crisis
    case "history": {
      const cov = ctx.coverage, cases = ctx.cases.measles;
      const y0 = Math.floor(Math.min(cov.MCV1.year[0], cases.year[0]) / 5) * 5, y1 = cov.MCV1.year.at(-1);
      const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
      const ser = (k) => cov[k].year.map((y, i) => ({ x: y, y: cov[k].coverage[i] }));
      const caseBy = Object.fromEntries(cases.year.map((y, i) => [y, cases.cases[i]]));
      return {
        title: `Measles vaccine coverage and reported cases, ${place}`,
        legend: [
          { label: "First dose (MCV1)", color: "--st-cov-1", kind: "line" },
          { label: "Second dose (MCV2)", color: "--st-cov-2", kind: "dash" },
          { label: "Reported measles cases", color: "--cat-1", kind: "box" },
        ],
        read: "Top: the share of children vaccinated each year (WHO and UNICEF estimates). Bottom: measles cases reported to WHO; a year with no bar had no report.",
        caption: `First-dose coverage averaged ${f["cov-decade"]} from ${f["cov-decade-from"]} to ${f["cov-decade-to"]}; in ${f["cov-last-year"]} the estimate ${f["cov-last-verb"]} ${f["cov-last"]}.`,
        layer: "duo", split: [5, 4],
        panels: ["Vaccine coverage, % of children (axis from 50%)", "Reported measles cases per year"],
        draw({ top, bottom }) {
          const L = 56, Rm = 18;
          drawChart(top, {
            series: [
              { name: "MCV1", color: "--st-cov-1", points: ser("MCV1"), width: 2.25 },
              { name: "MCV2", color: "--st-cov-2", points: ser("MCV2"), dash: "6 4" },
            ],
            hlines: [{ y: 95, label: "95%", anchor: "start", dy: 14 }],
            x: { start: y0 - 0.5, end: y1 + 0.5, count: 7, format: (v) => (Number.isInteger(v) && v % 5 === 0 ? String(v) : "") },
            y: { start: 50, end: 100, count: 5, format: (v) => `${v}%` },
            leftMargin: L,
            tooltip: ({ x }) => {
              const y = Math.round(x);
              const g = (k) => { const i = cov[k].year.indexOf(y); return i < 0 ? "–" : `${cov[k].coverage[i]}%`; };
              return tipHTML(String(y), [{ label: "MCV1", color: "--st-cov-1", value: g("MCV1") }, { label: "MCV2", color: "--st-cov-2", value: g("MCV2") }]);
            },
          });
          drawBarChart(bottom, {
            orient: "v", categories: years, barShare: 0.62,
            series: [{ label: "Reported cases", color: "--cat-1", values: years.map((y) => caseBy[y] ?? null) }],
            format: (v) => compact(v, 2), margin: { l: L, r: Rm, t: 14, b: 26 },
            catFormat: (y) => (y % 5 === 0 ? String(y) : ""), labelEvery: 1,
            valueLabels: (v) => (v >= 200 ? int(v) : null),
            tooltip: (i) => tipRows(String(years[i]), [{ label: "Reported cases", color: "--cat-1", value: caseBy[years[i]] == null ? "no report" : int(caseBy[years[i]]) }]),
          });
        },
        table: {
          caption: `Measles vaccine coverage (WHO and UNICEF estimates, %) and reported measles cases (WHO), ${place}`,
          columns: [{ key: "y", label: "Year" }, { key: "c1", label: "MCV1 coverage (%)" }, { key: "c2", label: "MCV2 coverage (%)" }, { key: "cs", label: "Reported cases", format: (v) => (v == null ? "–" : int(v)) }],
          rows: years.filter((y) => y >= Math.min(cov.MCV1.year[0], cases.year[0])).map((y) => {
            const g = (k) => { const i = cov[k].year.indexOf(y); return i < 0 ? "–" : cov[k].coverage[i]; };
            return { y, c1: g("MCV1"), c2: g("MCV2"), cs: caseBy[y] };
          }),
        },
      };
    }
    // ---------------------------------------------------------------- 2. who is immune today
    case "immunity": {
      // shares by age: every model age group (single years under five)
      const P = m.now.profile, labels = ageLabels(m.ages);
      const series = [
        { key: "unvaccinated", label: "Unvaccinated, can be infected", color: "--imm-susceptible" },
        { key: "breakthrough", label: "Vaccinated, can still be infected", color: "--st-imm-breakthrough" },
        { key: "vaccine", label: "Protected by vaccination", color: "--imm-vaccine" },
        { key: "infection", label: "Immune after infection", color: "--imm-infection" },
      ].map((s) => ({ ...s, values: P.map((p) => 100 * p[s.key]) }));
      const eff = P.map((p) => 100 * p.eff_susc);
      return {
        title: `Immunity to measles by age today, ${place}`,
        legend: series.map((s) => ({ label: s.label, color: s.color, kind: "box" })),
        read: "Each bar is one age group (100% is everyone of that age). The two red segments at the foot of each bar are the people who can still be infected. This is the average of the fitted runs, not a survey of this population.",
        caption: `Fitted, not measured here: ${f["susc-now"]} of people can still be infected, between ${f["susc-lo"]} and ${f["susc-hi"]} across the fitted runs.`,
        layer: "svg",
        draw(el) {
          drawBarChart(el, {
            orient: "v", stacked: true, categories: labels, series, domain: [0, 100], ticks: [0, 25, 50, 75, 100],
            format: (v) => `${v}%`, axisLabel: "Age (years)",
            margin: { l: 48, r: 8, t: 16, b: 46 }, emphasis: under5Groups(m.ages),
            tooltip: (i) => tipRows(`${cap(ageWordsOf(m.ages, i))} · ${sig(P[i].population, 2)} people`, [
              ...series.map((s) => ({ label: s.label, color: s.color, value: `${s.values[i].toFixed(1)}%` })),
              { label: "Can be infected, in all", color: "--chart-ink", value: `${eff[i].toFixed(1)}%` },
            ]),
          });
        },
        table: {
          caption: `Immunity to measles by age today (% of each age group; average of the fitted runs), ${place}. Babies under one are shown before the protection they get from their mothers' antibodies, which the model counts when it works out R today.`,
          columns: [{ key: "a", label: "Age group" }, ...series.map((s) => ({ key: s.key, label: s.label, format: (v) => v.toFixed(1) })), { key: "e", label: "Can be infected, in all", format: (v) => v.toFixed(1) }, { key: "n", label: "People", format: int }],
          rows: labels.map((a, i) => ({ a, ...Object.fromEntries(series.map((s) => [s.key, s.values[i]])), e: eff[i], n: P[i].population })),
        },
      };
    }
    // ---------------------------------------------------------------- 3. the reproduction number today, 13 settings
    case "reff": {
      const spec = [];
      for (const k of KINDS) {
        if (!rows.some((r) => r.kind === k)) continue;
        spec.push({ header: KIND[k].reff, narrowHeader: KIND[k].reffNarrow });
        rows.filter((r) => r.kind === k).sort((a, b) => b.reff.med - a.reff.med)
          .forEach((r) => spec.push({ label: SHORT_NAME[r.iso] ?? r.name, narrowLabel: NARROW_NAME[r.iso], emphasis: r.iso === ISO, range: r.reff, r }));
      }
      const lo = Math.min(...rows.map((r) => r.reff.lo)), hi = Math.max(...rows.map((r) => r.reff.hi));
      const d0 = lo < 0.5 ? 0.25 : 0.5, d1 = hi > 4.4 ? 8.5 : 4.5;
      return {
        title: `Reproduction number for measles today, ${rows.length} settings`,
        legend: [
          { label: "Middle fitted run", color: "--cat-1", kind: "dot" },
          { label: "Half of fitted runs", color: "--cat-1", kind: "thick" },
          { label: "95% of fitted runs", color: "--cat-1", kind: "thin" },
          { label: "R = 1", color: "--chart-threshold", kind: "dash" },
        ],
        read: "Each row is one setting, grouped by whether a large outbreak within five years comes in at least half of runs (likely) or fewer (unlikely) while routine immunisation continues as now. The dot is the middle estimate of R today; the thick bar holds half of that setting's fitted runs and the thin line 95%. To the right of the dashed line an outbreak can grow. The scale is logarithmic (0.5 to 1 is as wide as 1 to 2), which separates the settings close to 1.",
        caption: `R today, in the middle of the fitted runs, runs ${f["reff-span"]}.`,
        layer: "svg",
        draw(el) {
          drawRowChart(el, {
            rows: spec, color: "--cat-1", domain: [d0, d1], log: true,
            ticks: [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8].filter((t) => t >= d0 && t <= d1), narrowTicks: [0.25, 0.5, 1, 2, 4, 8].filter((t) => t >= d0 && t <= d1),
            format: (v) => `${v}`, ref: { x: 1, label: "R = 1" }, axisLabel: "Reproduction number today, R",
            tooltip: (row) => tipRows(row.r.name, [
              { label: "R today, middle", color: "--cat-1", value: r2(row.r.reff.med) },
              { label: "Half of the fitted runs", color: "--cat-1", value: `${r2(row.r.reff.q1)} to ${r2(row.r.reff.q3)}` },
              { label: "95% of fitted runs", color: "--cat-1", value: `${r2(row.r.reff.lo)} to ${r2(row.r.reff.hi)}` },
              { label: "Above 1 in", color: "--chart-threshold", value: pct(row.r.pReffAbove1) },
            ]),
          });
        },
        table: {
          caption: "Reproduction number for measles today, by setting: middle and ranges across each setting's fitted runs",
          columns: [{ key: "n", label: "Setting" }, { key: "k", label: "Group" }, { key: "m", label: "R today (middle)" }, { key: "h", label: "Half of fitted runs" }, { key: "r", label: "95% of fitted runs" }, { key: "p", label: "Share with R above 1" }, { key: "s", label: "Can be infected (middle)" }],
          rows: spec.filter((x) => x.r).map(({ r }) => ({ n: r.name, k: KIND[r.kind].table, m: r2(r.reff.med), h: `${r2(r.reff.q1)} to ${r2(r.reff.q3)}`, r: `${r2(r.reff.lo)} to ${r2(r.reff.hi)}`, p: pct(r.pReffAbove1), s: pc1(r.susc.med) })),
        },
      };
    }
    // ---------------------------------------------------------------- 4. vaccination stops: the gap opens, R passes 1
    case "drift": {
      const keys = ["keep", "stop"];
      const N = Math.min(S.keep.reff.med.length, Math.floor((2 * 365) / 28) + 1);
      const part = (key, scale) => ({
        series: keys.map((k) => ({ name: k, label: SC[k].short, color: SC[k].color, width: k === "stop" ? 2.5 : 2, points: S[k][key].med.slice(0, N).map((v, i) => ({ x: snapX(i), y: scale * v })) })),
        bands: keys.map((k) => ({ color: SC[k].color, opacity: ribbon() * (k === "stop" ? 1 : 0.8), points: S[k][key].med.slice(0, N).map((_, i) => ({ x: snapX(i), lo: scale * S[k][key].lo[i], hi: scale * S[k][key].hi[i] })) })),
      });
      const ext = (key, scale) => keys.flatMap((k) => [...S[k][key].lo.slice(0, N), ...S[k][key].hi.slice(0, N)]).map((v) => scale * v);
      const tip = (key, fmt) => ({ x }) => {
        const i = Math.max(0, Math.min(N - 1, Math.round((x * 365) / 28)));
        return tipHTML(`Month ${mths(28 * i)}`, keys.map((k) => ({ label: `${SC[k].short}, middle run`, color: SC[k].color, value: `${fmt(S[k][key].med[i])} (${fmt(S[k][key].lo[i])} to ${fmt(S[k][key].hi[i])})` })));
      };
      return {
        title: `Susceptibility and the reproduction number, first two years, ${place}`,
        legend: [legendLine("keep", "Maintained, middle run"), legendLine("stop", "Stopped, middle run"), { label: "95% of runs", color: SC.stop.color, kind: "band" }, { label: "R = 1", color: "--chart-threshold", kind: "dash" }],
        read: "Top: the share of people who can be infected. Bottom: the reproduction number, R. Lines are the middle run at each date and bands hold 95% of runs. Where the lower band falls away, an outbreak has already begun in the earliest runs.",
        caption: `With routine immunisation stopped, R ${f["cross-short"]}.`,
        layer: "duo", split: [1, 1],
        panels: ["People who can be infected, % (axis not from 0)", "Reproduction number, R (axis not from 0)"],
        draw({ top, bottom }) {
          const s = ext("susc", 100), r = ext("reff", 1);
          drawChart(top, {
            ...part("susc", 100), x: xYears(2, top, ""), y: { start: Math.max(0, Math.floor(Math.min(...s)) - 1), end: Math.ceil(Math.max(...s)) + 1, count: 4, format: (v) => `${v}%` },
            directLabels: true, rightMargin: 92, leftMargin: 52, tooltip: tip("susc", (v) => pc1(v)),
          });
          drawChart(bottom, {
            ...part("reff", 1), x: xYears(2, bottom, ""), y: { start: Math.floor(Math.min(...r) * 5) / 5 - 0.2, end: Math.ceil(Math.max(...r) * 5) / 5 + 0.1, count: 4, format: (v) => nice(v, 1) },
            hlines: [{ y: 1, label: "R = 1", anchor: "start", dy: -6 }],
            directLabels: true, rightMargin: 92, leftMargin: 52, tooltip: tip("reff", r2),
          });
        },
        table: {
          caption: `People who can be infected (%) and reproduction number over the first two years, ${place}: middle run (95% of runs)`,
          columns: [{ key: "mo", label: "Month" }, ...keys.flatMap((k) => [{ key: `${k}s`, label: `${SC[k].short}: can be infected (%)` }, { key: `${k}r`, label: `${SC[k].short}: R` }])],
          rows: Array.from({ length: N }, (_, i) => i).filter((i) => i % 2 === 0).map((i) => ({
            mo: mths(28 * i),
            ...Object.fromEntries(keys.flatMap((k) => [
              [`${k}s`, `${(100 * S[k].susc.med[i]).toFixed(1)} (${(100 * S[k].susc.lo[i]).toFixed(1)} to ${(100 * S[k].susc.hi[i]).toFixed(1)})`],
              [`${k}r`, `${r2(S[k].reff.med[i])} (${r2(S[k].reff.lo[i])} to ${r2(S[k].reff.hi[i])})`],
            ])),
          })),
        },
      };
    }
    // ---------------------------------------------------------------- 5. how soon: the chance of a large outbreak
    case "chance": {
      const keys = ["keep", "half", "stop"];
      const P = Object.fromEntries(keys.map((k) => [k, chance(S[k])]));
      return {
        title: `Chance that a large measles outbreak has happened, ${place}`,
        legend: [legendLine("keep"), legendLine("half"), legendLine("stop"), { label: "Stopped, at the end of years 1 to 3", color: SC.stop.color, kind: "dot" }],
        read: `The share of the ${n} model runs that have had a large outbreak (more than 1 in 100 people infected within 12 months) by each month. A line that climbs early means outbreaks follow quickly; the gap between lines is what routine immunisation changes.`,
        caption: `If routine immunisation stops: ${ofRuns(S.stop.p100.byYear[0], n)} runs by the end of year 1, ${ofRuns(S.stop.p100.byYear[1], n)} by the end of year 2, ${ofRuns(S.stop.p100.byYear[2], n)} by the end of year 3.`,
        layer: "line",
        draw(el) {
          const narrow = narrowEl(el);
          drawChart(el, {
            series: keys.map((k) => ({ name: k, label: SC[k].short, color: SC[k].color, dash: SC[k].dash, width: k === "stop" ? 2.5 : 2, points: P[k].map((p, mth) => ({ x: mth / 12, y: 100 * p })) })),
            scatter: [{ name: "stop-years", color: SC.stop.color, radius: 4.5, opacity: 1, points: [1, 2, 3].map((y) => ({ x: y, y: 100 * S.stop.p100.byYear[y - 1] })) }],
            x: xYears(5, el), y: { start: 0, end: 100, count: 5, format: (v) => `${Math.round(v)}%`, label: narrow ? "" : "Share of model runs" },
            leftMargin: narrow ? 48 : 64, tooltipRadius: 60,
            tooltip: ({ x }) => {
              const mth = Math.max(0, Math.min(P.stop.length - 1, Math.round(x * 12)));
              return tipHTML(mth % 12 === 0 && mth > 0 ? `By the end of year ${mth / 12}` : `By month ${mth}`, keys.map((k) => ({ label: SC[k].short, color: SC[k].color, value: `${ofRuns(P[k][mth], n)} runs` })));
            },
          });
        },
        table: {
          caption: `Share of ${n} model runs that have had a large outbreak (more than 1 in 100 people infected within 12 months) by each month, ${place}`,
          columns: [{ key: "mo", label: "Month" }, ...keys.map((k) => ({ key: k, label: SC[k].short, format: (v) => pct(v, 1) }))],
          rows: P.stop.map((_, mth) => mth).filter((mth) => mth % 3 === 0).map((mth) => ({ mo: mth, ...Object.fromEntries(keys.map((k) => [k, P[k][mth]])) })),
        },
      };
    }
    // ---------------------------------------------------------------- 6. single futures
    case "futures": {
      const keys = ["keep", "stop"];
      const W = S.stop.inc.med.length;
      const line = (Q) => Q.med.map((y, w) => ({ x: weekX(w), y }));
      const area = (Q, a, b) => Q.med.map((_, w) => ({ x: weekX(w), lo: Q[a][w], hi: Q[b][w] }));
      const top = Math.max(...keys.flatMap((k) => [...S[k].inc.hi, ...m.sample[k].map((r) => Math.max(...r))]));
      return {
        title: `New measles infections per week over five years, ${place}`,
        legend: [
          legendLine("stop", "Stopped, middle run"), legendLine("keep", "Maintained, middle run"),
          { label: "Half of runs / 95% of runs", color: SC.stop.color, kind: "band" },
          { label: "Single runs", color: SC.stop.color, kind: "thin" },
        ],
        read: `Thin lines are ${m.sample.stop.length} single runs of each future, each one possible epidemic. The thick line is the middle of all ${n} runs week by week; the darker band holds half of them and the paler band 95%. No single run follows the middle line.`,
        caption: `The same ${m.sample.stop.length} model runs under both futures. With routine immunisation maintained, ${keepBigSample(m)} a large outbreak.`,
        layer: "line",
        draw(el) {
          const series = [];
          for (const k of keys) m.sample[k].forEach((r, i) => series.push({ name: `run-${k}-${i}`, color: SC[k].color, width: 1, opacity: k === "stop" ? 0.34 : 0.4, points: Array.from(r, (y, w) => ({ x: weekX(w), y })) }));
          series.push({ name: "keep", label: SC.keep.short, color: SC.keep.color, points: line(S.keep.inc), width: 2 });
          series.push({ name: "stop", label: SC.stop.short, color: SC.stop.color, points: line(S.stop.inc), width: 2.75 });
          drawChart(el, {
            series,
            bands: [
              { color: SC.keep.color, points: area(S.keep.inc, "lo", "hi"), opacity: 0.08 }, { color: SC.keep.color, points: area(S.keep.inc, "q1", "q3"), opacity: 0.12 },
              { color: SC.stop.color, points: area(S.stop.inc, "lo", "hi"), opacity: 0.1 }, { color: SC.stop.color, points: area(S.stop.inc, "q1", "q3"), opacity: 0.16 },
            ],
            x: xYears(5, el), y: { start: 0, end: top * 1.04, count: 5, format: (v) => compact(v, 2), label: narrowEl(el) ? "" : "Infections per week" },
            directLabels: true, rightMargin: 96, leftMargin: narrowEl(el) ? 48 : 64,
            tooltip: ({ x, y, metadata }) => {
              const w = Math.max(0, Math.min(W - 1, Math.round((x * 365 - 3.5) / 7)));
              const run = /^run-(keep|stop)/.exec(metadata?.series ?? "");
              return tipHTML(`Week ${w + 1} (month ${Math.round(weekX(w) * 12)})`, [
                ...(run ? [{ label: `This single run (${SC[run[1]].short.toLowerCase()})`, color: SC[run[1]].color, value: compact(y) }] : []),
                ...["stop", "keep"].map((k) => ({ label: `${SC[k].short}, middle run`, color: SC[k].color, value: `${compact(S[k].inc.med[w])} (${compact(S[k].inc.lo[w])} to ${compact(S[k].inc.hi[w])})` })),
              ]);
            },
          });
        },
        table: {
          caption: `New measles infections per week, ${place}: middle run and 95% of ${n} runs, every fourth week`,
          columns: [{ key: "w", label: "Week" }, ...["stop", "keep"].flatMap((k) => [{ key: `${k}m`, label: `${SC[k].short}: middle run`, format: int }, { key: `${k}l`, label: "lower", format: int }, { key: `${k}h`, label: "upper", format: int }])],
          rows: Array.from({ length: Math.ceil(W / 4) }, (_, j) => {
            const w = j * 4, r = { w: w + 1 };
            keys.forEach((k) => { r[`${k}m`] = S[k].inc.med[w]; r[`${k}l`] = S[k].inc.lo[w]; r[`${k}h`] = S[k].inc.hi[w]; });
            return r;
          }),
          note: "Single runs are drawn on the chart but not tabulated.",
        },
      };
    }
    // ---------------------------------------------------------------- 7. who is infected
    case "ages": {
      // counts by age: five-year groups, with the single years under five added into 0–4
      const keys = ["keep", "stop"], groups = fiveYearGroups(m.ages).labels;
      return {
        title: `Measles infections by age over five years, ${place}`,
        legend: [...keys.map((k) => ({ label: SC[k].label, color: SC[k].color, kind: "box" })), { label: "95% of runs", color: "--chart-ink", kind: "whisker" }],
        read: `Bars are the middle run for each age group over five years; whiskers hold 95% of the ${n} runs. With routine immunisation maintained the bars are too small to see: the whiskers show the runs in which an outbreak still happens.`,
        caption: `Children under five: ${f["u5-stop-lo"]} to ${f["u5-stop-hi"]} infections if routine immunisation stops, ${f["u5-keep-lo"]} to ${f["u5-keep-hi"]} if it is maintained.`,
        layer: "svg",
        draw(el) {
          drawBarChart(el, {
            orient: "v", categories: groups, barShare: 0.82,
            series: keys.map((k) => ({ label: SC[k].short, color: SC[k].color, values: S[k].byAge5.map((q) => q.med), lo: S[k].byAge5.map((q) => q.lo), hi: S[k].byAge5.map((q) => q.hi) })),
            format: (v) => compact(v, 2), axisLabel: "Age group (years)", margin: { l: 52, r: 8, t: 30, b: 46 },
            bands: [{ from: 0, to: 0, label: narrowEl(el) ? "" : "Under 5" }], emphasis: [0],
            tooltip: (i) => tipRows(`Ages ${groups[i]}`, keys.map((k) => ({ label: `${SC[k].short}, middle run`, color: SC[k].color, value: compact(S[k].byAge5[i].med), sub: `95% of runs: ${compact(S[k].byAge5[i].lo)} to ${compact(S[k].byAge5[i].hi)}` }))),
          });
        },
        table: {
          caption: `Measles infections by age group over five years, ${place}: middle run (95% of ${n} runs)`,
          columns: [{ key: "a", label: "Age group" }, ...keys.map((k) => ({ key: k, label: SC[k].short }))],
          rows: groups.map((a, i) => ({ a, ...Object.fromEntries(keys.map((k) => [k, `${int(S[k].byAge5[i].med)} (${int(S[k].byAge5[i].lo)} to ${int(S[k].byAge5[i].hi)})`])) })),
        },
      };
    }
    // ---------------------------------------------------------------- 8. the other settings: not all have two years
    case "settings": {
      const Y = 2;
      const spec = [];
      for (const k of KINDS) {
        if (!rows.some((r) => r.kind === k)) continue;
        spec.push({ header: KIND[k].reff, narrowHeader: KIND[k].reffNarrow });
        rows.filter((r) => r.kind === k).sort((a, b) => b.pOutbreak.keep[Y - 1] - a.pOutbreak.keep[Y - 1] || b.pOutbreak.stop[Y - 1] - a.pOutbreak.stop[Y - 1] || a.name.localeCompare(b.name))
          .forEach((r) => spec.push({ label: SHORT_NAME[r.iso] ?? r.name, narrowLabel: NARROW_NAME[r.iso], emphasis: r.iso === ISO, pair: { from: 100 * r.pOutbreak.keep[Y - 1], to: 100 * r.pOutbreak.stop[Y - 1] }, r }));
      }
      const three = (a) => a.slice(0, 3).map((v) => pct(v)).join(" / ");
      return {
        title: `Chance of a large measles outbreak within ${Y} years, ${rows.length} settings`,
        legend: [{ label: SC.keep.label, color: SC.keep.color, kind: "ring" }, { label: SC.stop.label, color: SC.stop.color, kind: "dot" }],
        read: `Each row is one setting. The ring is the share of ${D.ov.runs} model runs with a large outbreak within ${Y} years if routine immunisation is maintained; the red dot, if it stops. The line between them is what stopping adds. A dot inside a ring means no difference.`,
        caption: `Grouped as in step 3: whether a large outbreak within five years is likely (in at least half of runs) while routine immunisation continues as now.`,
        layer: "svg",
        draw(el) {
          drawRowChart(el, {
            rows: spec, fromColor: SC.keep.color, toColor: SC.stop.color, domain: [0, 100], ticks: [0, 25, 50, 75, 100], format: (v) => `${v}%`,
            axisLabel: narrowEl(el) ? "Share of model runs" : `Share of model runs with a large outbreak within ${Y} years`,
            tooltip: (row) => tipRows(row.r.name, [
              { label: `Maintained, within ${Y} years`, color: SC.keep.color, value: pct(row.r.pOutbreak.keep[Y - 1]) },
              { label: `Stopped, within ${Y} years`, color: SC.stop.color, value: pct(row.r.pOutbreak.stop[Y - 1]), sub: `Within 1 / 2 / 3 years: maintained ${three(row.r.pOutbreak.keep)}; stopped ${three(row.r.pOutbreak.stop)}` },
              { label: "Extra infections in under-fives, 5 years", color: "--text-muted", value: `${compact(row.r.extraU5.lo)} to ${compact(row.r.extraU5.hi)}` },
            ]),
          });
        },
        table: {
          caption: `Share of ${D.ov.runs} model runs with a large measles outbreak (more than 1 in 100 people infected within 12 months) within 1 / 2 / 3 years`,
          columns: [{ key: "n", label: "Setting" }, { key: "k", label: "Group" }, { key: "a", label: "Maintained: 1 / 2 / 3 years" }, { key: "b", label: "Stopped: 1 / 2 / 3 years" }, { key: "x", label: "Extra infections in under-fives over five years if stopped (95% of runs)" }],
          rows: spec.filter((x) => x.r).map(({ r }) => ({ n: r.name, k: KIND[r.kind].table, a: three(r.pOutbreak.keep), b: three(r.pOutbreak.stop), x: `${compact(r.extraU5.med)} (${compact(r.extraU5.lo)} to ${compact(r.extraU5.hi)})` })),
        },
      };
    }
    // ---------------------------------------------------------------- 9. what drives the range, and over to the explorer
    case "explore": {
      const G = D.byImm;
      const spec = [{ header: "If today's immunity is\u2026", narrowHeader: "If immunity is\u2026" },
        ...G.map((g) => ({ label: g.label, narrowLabel: g.narrowLabel, g, tick: g.stop.length ? median(g.stop) / 365 : null, dots: [{ values: g.stop.map((d) => d / 365), color: SC.stop.color }, { values: g.keep.map((d) => d / 365), color: SC.keep.color, ring: true }] }))];
      const when = (a) => (a.length ? `${yrs(median(a))} years (${yrs(quantile(a, 0.025))} to ${yrs(quantile(a, 0.975))})` : "\u2013");
      return {
        title: `When the large outbreak arrives, run by run, ${place}`,
        legend: [
          { label: "Stopped: one run", color: SC.stop.color, kind: "dot" },
          { label: "Stopped: middle run of the row", color: "--chart-ink", kind: "tick" },
          { label: "Maintained: one run with a large outbreak", color: SC.keep.color, kind: "ring" },
        ],
        read: `Each red dot is one of the ${n} runs with routine immunisation stopped, placed at the time its large outbreak has happened. Each run started from one fitted run; the rows split the runs in three by R today in that fitted run, from the most immune third at the top to the least immune at the bottom. Rings are the runs that have a large outbreak even with routine immunisation maintained; a row without rings has none.`,
        caption: `The less immune the starting point, the sooner the outbreak: about ${f["imm-early"]} years in the middle run of the bottom row, ${f["imm-late"]} in the top row.`,
        layer: "svg",
        draw(el) {
          const narrow = narrowEl(el);
          drawRowChart(el, {
            rows: spec, domain: [0, pse.years], ticks: Array.from({ length: pse.years + 1 }, (_, i) => i), labelWidth: [92, 176],
            format: (v) => (v === 0 ? "0" : narrow ? `${v}y` : `${v} yr`), axisLabel: narrow ? "Time until the large outbreak" : "Time from the start until the large outbreak has happened",
            tooltip: (row) => tipRows(`${row.g.label} \u00b7 ${row.g.n} runs`, [
              { label: "Stopped: outbreak arrives after", color: SC.stop.color, value: when(row.g.stop) },
              { label: "Maintained: runs with a large outbreak", color: SC.keep.color, value: `${row.g.keep.length} of ${row.g.n}`, sub: `R today in these runs: ${r2(row.g.reff[0])} to ${r2(row.g.reff[1])}` },
            ]),
          });
        },
        table: {
          caption: `Model runs grouped by how immune their fitted run is, ${place}: when the large outbreak arrives (middle run and 95% of runs in the group)`,
          columns: [{ key: "l", label: "Starting point" }, { key: "o", label: "R today in these runs" }, { key: "n", label: "Runs" }, { key: "s", label: "Stopped: arrives after" }, { key: "h", label: "Halved: arrives after" }, { key: "k", label: "Maintained: runs with a large outbreak" }],
          rows: G.map((g) => ({ l: g.label, o: `${r2(g.reff[0])} to ${r2(g.reff[1])}`, n: g.n, s: when(g.stop), h: when(g.half), k: `${g.keep.length} of ${g.n}` })),
        },
      };
    }
    default: return null;
  }
}
