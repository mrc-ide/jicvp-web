// Derived quantities and the generated sentences of a country brief. Everything here is computed from the precomputed
// runs (data/precomputed/<ISO>.json), the cross-setting overview and the summary of the fitted worlds (data/worlds.json);
// nothing is written by hand per country. The rules of the house (notes: uncertainty first): ranges and frequencies
// rather than single figures, "the middle run" when one figure is needed, "the model has", never "there will be".
import { DISEASE_COLOR, MINUS, esc, nice, pct, roundTo } from "../common.js";
import { MONTH, YEAR, quantiles } from "../summary.js";
import { under5Groups } from "../ages.js";

// ------------------------------------------------------------------ words and numbers
export const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
export const lc = (s) => s.toLowerCase();
/** a country name as it reads mid-sentence ("the United Kingdom") */
export const inText = (name) => (/^(United |Democratic Republic|Republic of|Netherlands|Philippines|Gambia|Central African)/.test(name) ? `the ${name}` : name);
/** a short name for chart rows */
export const shortName = (iso, name, narrow = false) => ({ COD: "DR Congo", ...(narrow ? { GBR: "UK", PNG: "Papua N. Guinea" } : {}) })[iso] ?? name;
const B = (s) => `<strong>${s}</strong>`;

/** a count in running text, to three significant figures: 304,000; 1.21 million */
export function num(v) {
  if (v == null || Number.isNaN(v)) return "–";
  const a = Math.abs(v), sign = v < 0 ? MINUS : "";
  if (a >= 1e9) return `${sign}${+(a / 1e9).toPrecision(3)} billion`;
  if (a >= 1e6) return `${sign}${+(a / 1e6).toPrecision(3)} million`;
  return sign + (a < 1000 ? `${Math.round(a)}` : nice(a));
}
/** a range of counts in running text: "730,000 to 1.21 million", "1.13 to 1.21 million" */
export function span(q) {
  if (!q) return "–";
  const lo = Math.abs(q.lo) < 0.5 ? 0 : q.lo, hi = q.hi;
  if (lo < 0 && hi > 0) return `${num(-lo)} fewer to ${num(hi)} more`;
  if (Math.abs(lo) >= 1e6 && Math.abs(hi) >= 1e6 && Math.abs(hi) < 1e9) return `${+(lo / 1e6).toPrecision(3)} to ${+(hi / 1e6).toPrecision(3)} million`;
  return `${num(lo)} to ${num(hi)}`;
}
/** share of runs as a whole number out of 100 */
export const per100 = (p) => roundTo(100 * p);
/** "26", "fewer than 1", "more than 99": runs out of every 100 */
export function n100(p) {
  if (p <= 0) return "0";
  if (p >= 1) return "100";
  const k = per100(p);
  return k === 0 ? "fewer than 1" : k === 100 ? "more than 99" : `${k}`;
}
/** "every run", "no run", "26 in 100 runs" */
export const freqRuns = (p) => (p >= 1 ? "every run" : p <= 0 ? "no run" : `${n100(p)} in 100 runs`);
/** share of runs for a table or tile: 0%, <1%, 26%, >99%, 100% */
export function share(p) {
  if (p == null) return "–";
  if (p <= 0) return "0%";
  if (p >= 1) return "100%";
  const k = per100(p);
  return k === 0 ? "<1%" : k === 100 ? ">99%" : `${k}%`;
}
/** a share of people: one decimal below 10%, whole numbers above */
export const pctPeople = (v) => pct(v, v < 0.0995 ? 1 : 0);
/** how long after the start, as the explorer writes it: months up to a year and a half, then years */
export function when(days, unit) {
  if (days == null) return "–";
  const m = days / MONTH;
  const u = unit ?? (m < 18 ? "months" : "years");
  if (u === "years") return `${(m / 12).toFixed(1)} years`;
  const k = Math.max(1, Math.round(m));
  return `${k} month${k === 1 ? "" : "s"}`;
}
/** one unit for every time in a sentence, so that they compare: years once a middle value reaches 18 months or an
 *  upper limit passes three years, months otherwise. qs: [{lo, med, hi}] in days */
export const timeUnit = (...qs) => (qs.some((q) => q && (q.med / MONTH >= 18 || q.hi / MONTH > 36)) ? "years" : "months");
export function whenRange(lo, hi, unit) {
  const a = when(lo, unit), b = when(hi, unit);
  const ua = a.replace(/^[\d.]+ /, ""), ub = b.replace(/^[\d.]+ /, "");
  return ua === ub || (ua === "month" && ub === "months") ? `${a.replace(/ \w+$/, "")} to ${b}` : `${a} to ${b}`;
}
const YEARS_WORD = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const years = (n) => `${YEARS_WORD[n] ?? n} year${n === 1 ? "" : "s"}`;

// ------------------------------------------------------------------ measles: the benchmarked disease
/**
 * What kind of setting this is for measles, from the data:
 *   endemic    measles circulating (reported at 2 or more per million) and large outbreaks continue even if routine
 *              immunisation is maintained (at least half of runs within the horizon)
 *   above      otherwise, R above 1 in at least 9 in 10 runs: an outbreak can already grow
 *   near       R above 1 in more than 1 in 10 runs but fewer than 9 in 10
 *   protected  R below 1 in at least 9 in 10 runs
 * and which measure leads the messages: where the maintained scenario has a large outbreak within three years in at
 * least 9 in 10 runs, the chance of an outbreak says little and the difference between scenarios leads.
 */
export function deriveMeasles(data, recon) {
  const d = data.diseases.measles;
  const rs = recon?.settings?.[`${data.iso}_measles`] ?? null;
  const S = d.scenarios, C = d.contrasts, R = d.runs;
  const pA = d.now.pReffAbove1;
  const keepBy = S.keep.p100.byYear, halfBy = S.half.p100.byYear, stopBy = S.stop.p100.byYear;
  const horizon = keepBy.length;
  const circ = !!rs?.circulating_now;
  const kind = circ && keepBy.at(-1) >= 0.5 ? "endemic" : pA >= 0.9 ? "above" : pA > 0.1 ? "near" : "protected";
  const lead = keepBy[Math.min(2, horizon - 1)] >= 0.9 ? "difference" : "chance";
  // differences in arrival (days) within runs, over the runs in which both scenarios pass the mark
  const paired = (a, b) => {
    const out = [];
    R.p100day[a].forEach((v, i) => { const w = R.p100day[b][i]; if (v != null && w != null) out.push(v - w); });
    return out.length >= 10 ? { ...quantiles(out), n: out.length } : null;
  };
  const popTotal = d.now.profile.reduce((a, r) => a + r.population, 0);
  return {
    id: "measles", d, rs, S, C, R, pA, kind, lead, circ, last: rs?.last_circulating ?? null, horizon, keepBy, halfBy, stopBy,
    delayHalf: paired("half", "stop"), sooner: paired("keep", "stop"),
    u5share: quantiles(R.total.stop.map((t, i) => (t > 0 ? R.under5.stop[i] / t : 0))).med, // within runs
    u5pop: popTotal > 0 ? under5Groups(d.ages).reduce((a, i) => a + d.now.profile[i].population, 0) / popTotal : null,
  };
}

/** the label on the situation line */
export const kindLabel = (M) => ({ above: "R already above 1", near: M.pA >= 0.5 ? "R probably above 1" : "R below 1 in most runs", endemic: "Measles circulating", protected: M.pA > 0 ? "R below 1 in nearly every run" : "R below 1 in every run" })[M.kind];

/** the situation line: where measles stands today, in words, with R and susceptibility as ranges */
export function situation(M, name) {
  const { d, kind, circ, last, pA } = M;
  const place = esc(inText(name)), r = d.now.reff, s = d.now.susc;
  const circulation = circ
    ? (kind === "endemic"
      ? `Measles is circulating in ${place} (2 or more reported cases per million people in the latest year of data).`
      : `Measles is still reported in ${place} (2 or more cases per million people in the latest year of data).`)
    : last
      ? `Measles has not circulated in ${place} since ${last}, the last year with 2 or more reported cases per million people.`
      : `Measles is not circulating in ${place}.`;
  const above = pA <= 0 ? "below 1 in every run" : pA >= 1 ? "above 1 in every run" : `above 1 in ${share(pA)} of runs`;
  const meaning = {
    above: "immunity gaps have opened and an outbreak can already grow",
    near: pA >= 0.5 ? "an outbreak may already be able to grow" : "in most runs introductions fade out for now, but in some an outbreak can already grow",
    // where a disease keeps circulating R sits around 1: infection removes susceptible people as fast as births add them
    endemic: pA >= 0.9 && r.lo > 1.05 ? "an epidemic can grow now, and more follow as children are born and missed by vaccination"
      : r.lo >= 0.8 && r.hi <= 1.3 ? "R sits around 1, as it does where a disease keeps circulating, and epidemics continue as children are born and missed by vaccination"
        : pA <= 0.1 ? "the country is between epidemics, and the next builds as children are born and missed by vaccination"
          : "an epidemic may already be growing, and more follow as children are born and missed by vaccination",
    protected: pA > 0 ? "in most runs each infection leads to fewer than one other, so introductions fade out for now" : "each infection leads to fewer than one other, so introductions fade out for now",
  }[kind];
  const infected = circ && kind === "endemic" && d.now.infected ? ` The model starts with ${span(d.now.infected)} people infected.` : "";
  return `${circulation} R today, the number of people one case would infect given the immunity people have on 1 January ${d.year_start ?? 2026}, is between ${B(nice(r.lo, 2))} and ${B(nice(r.hi, 2))} across model runs (each run is one simulation of the years ahead, starting from one fit of today's immunity; the middle run gives ${nice(r.med, 2)}), ${B(above)}: ${meaning}. `
    + `Between ${pctPeople(s.lo)} and ${pctPeople(s.hi)} of people can be infected, counting vaccinated people by the protection they lack.${infected}`;
}

/** runs out of every 100 with a large outbreak within one, two and <horizon> years: "0, 26 and 100" */
export const MARK_YEARS = (horizon) => [...new Set([1, 2, horizon])].filter((y) => y <= horizon);
const triple = (by) => {
  const v = MARK_YEARS(by.length).map((y) => n100(by[y - 1]));
  return v.length > 1 ? `${v.slice(0, -1).join(", ")} and ${v.at(-1)}` : v[0];
};
const fewer = (q) => (q.lo >= 0 ? `${span(q)} fewer infections` : `between ${num(-q.lo)} more and ${num(q.hi)} fewer infections`);

/** Four generated messages (HTML). Where the chance of an outbreak is informative it leads; otherwise the difference. */
export function measlesMessages(M) {
  const { S, C, kind, lead, pA, keepBy, halfBy, stopBy, horizon } = M;
  const out = [];
  const sf = S.stop.first.p100, kf = S.keep.first.p100;
  const ys = MARK_YEARS(horizon);
  const by = (y) => `by the end of year ${YEARS_WORD[y] ?? y}`;
  const within = ys.length === 3 ? `by the end of years ${YEARS_WORD[ys[0]]}, ${YEARS_WORD[ys[1]]} and ${YEARS_WORD[ys[2]]}` : ys.map(by).join(" and ");
  const over = `over ${years(horizon)}`;
  const mark = "more than 1 in 100 people infected within 12 months";

  // who: children under five (used by both leads)
  const who = () => {
    const sh = M.u5pop != null && M.u5share > 0
      ? `In the model, children under five are about ${pct(M.u5pop)} of people ${M.u5share > 1.5 * M.u5pop ? "but" : "and"} have about ${pct(M.u5share)} of the infections if routine immunisation stops. `
      : "";
    return `${B("Who.")} ${sh}${sh ? "It" : "The model"} has ${B(span(S.stop.under5))} infections in under-fives ${over} if it stops, against ${B(span(S.keep.under5))} if it is maintained`
      + ` (all ages: ${span(S.stop.total)} against ${span(S.keep.total)}).`;
  };
  const delay = M.delayHalf ? Math.round(M.delayHalf.med / MONTH) : null;

  if (lead === "chance") {
    // 1. how likely
    let s = `${B("How likely.")} If routine immunisation ${B("stops")}, the model has a large measles outbreak (${mark}) ${within} in ${B(triple(stopBy))} of every 100 runs. `
      + `If it is halved: ${triple(halfBy)}. If it is ${B("maintained")}: ${B(triple(keepBy))}.`;
    if (stopBy[0] === 0 && keepBy[0] === 0) s += " No run has one in the first year: there is still enough immunity, and it takes time for unvaccinated children to build up.";
    else if (keepBy.at(-1) >= 0.5) s += ` Maintaining routine immunisation lowers the chance but does not remove it${pA > 0.1 ? `, because R ${pA >= 0.5 ? "is probably" : "may be"} already above 1` : ""}.`;
    else if (pA > 0.1 && keepBy[0] > 0) s += " In some runs R is already above 1, so an outbreak can start in the first year whatever is done.";
    out.push(s);
    // 2. how soon
    if (sf.share > 0.05 && sf.med != null) {
      const both = kf.share >= 0.05 && kf.med != null;
      const u = both ? timeUnit(sf, kf) : timeUnit(sf);
      s = `${B("How soon.")} Where an outbreak follows a stop, it has typically arrived after ${B(when(sf.med, u))} (${whenRange(sf.lo, sf.hi, u)} across runs).`;
      if (both) s += ` In the ${n100(kf.share)} in 100 runs where one happens although routine immunisation is maintained, it typically arrives after ${when(kf.med, u)} (${whenRange(kf.lo, kf.hi, u)}).`;
      out.push(s);
    }
    // 3. who
    out.push(who());
    // 4. halving
    const h5 = halfBy.at(-1), s5 = stopBy.at(-1), k5 = keepBy.at(-1);
    const timing = delay == null ? "" : delay >= 1 ? `, about ${delay} month${delay === 1 ? "" : "s"} later than if it stops (the middle delay in the ${M.delayHalf.n} runs that have one either way)` : ", at about the same time as if it stops";
    s = h5 >= 0.9 * s5 && s5 > 0
      ? `${B("Halving")} routine immunisation delays the outbreak rather than preventing it: one still happens within ${years(horizon)} in ${freqRuns(h5)}${timing}.`
      : `${B("Halving")} routine immunisation instead of stopping it lowers the chance of a large outbreak within ${years(horizon)} from ${n100(s5)} to ${n100(h5)} in 100 runs (maintained: ${n100(k5)}).`;
    s += ` Compared with stopping, the model has ${fewer(C.stop_vs_half.total)} ${over}; compared with maintaining, ${span(C.half_vs_keep.total)} more.`;
    out.push(s);
  } else {
    // 1. the chance says little here
    const y = keepBy.findIndex((p) => p >= 0.9), z = stopBy.findIndex((p) => p >= 0.9);
    const whenAll = y === z || z < 0
      ? `${by(y + 1)} in ${freqRuns(keepBy[y])} even if routine immunisation is maintained${stopBy[y] !== keepBy[y] ? ` (${freqRuns(stopBy[y])} if it stops)` : ""}`
      : `${by(y + 1)} in ${freqRuns(keepBy[y])} even if routine immunisation is maintained, and ${by(z + 1)} in ${freqRuns(stopBy[z])} if it stops`;
    const why = kind === "above" ? `${B("An outbreak can already grow.")} R is above 1 in ${pA >= 1 ? "every run" : `${share(pA)} of runs`}, so`
      : kind === "endemic" ? `${B("Epidemics continue either way.")} Measles already circulates, so`
        : `${B("An outbreak is likely either way.")} In this setting`;
    out.push(`${why} the model has a large measles outbreak (${mark}) ${whenAll}. The chance of an outbreak therefore says little here: what routine immunisation changes is how many people are infected, and how soon.`);
    // 2. what stopping adds
    const sk = C.stop_vs_keep;
    out.push(`${B("What stopping adds.")} Compared with maintaining routine immunisation, stopping it adds ${B(span(sk.total))} infections ${over} (${num(sk.total.med)} in the middle run; more in ${freqRuns(sk.pMore)}), `
      + `of which ${B(span(sk.under5))} are in children under five.`);
    // 3. who
    out.push(who());
    // 4. how soon, and halving
    const gap = M.sooner ? Math.round(M.sooner.med / MONTH) : 0;
    const u = gap >= 1 && kf.med != null ? timeUnit(sf, kf) : timeUnit(sf);
    let s = gap >= 1 && kf.med != null
      ? `${B("How soon.")} Stopping brings the next large outbreak forward: it typically arrives after ${B(when(sf.med, u))} (${whenRange(sf.lo, sf.hi, u)}) if routine immunisation stops, against ${when(kf.med, u)} (${whenRange(kf.lo, kf.hi, u)}) if it is maintained.`
      : `${B("How soon.")} The outbreak arrives at much the same time whatever is done: typically after ${B(when(sf.med, u))} (${whenRange(sf.lo, sf.hi, u)}).`;
    s += ` If routine immunisation is halved rather than stopped, the model has ${fewer(C.stop_vs_half.total)} ${over}${delay != null && delay >= 1 ? `, and the outbreak arrives about ${delay} month${delay === 1 ? "" : "s"} later (the middle delay in the ${M.delayHalf.n} runs that have one either way)` : ""}.`;
    out.push(s);
  }
  return out;
}

// ------------------------------------------------------------------ what drives the range
/**
 * Group the runs into thirds by what each one assumes (how transmissible the disease is, and how easily it could
 * spread today) and summarise stopped against maintained in each group, as the explorer does.
 */
export function sensitivity(d, horizon) {
  const R = d.runs, n = R.R0.length, lastDay = horizon * YEAR;
  const idx = Array.from({ length: n }, (_, i) => i);
  const hit = (k, i) => R.p100day[k][i] != null && R.p100day[k][i] <= lastDay;
  const groups = [];
  const add = (label, kind, f) => {
    const ii = idx.filter(f);
    if (ii.length < 3) return;
    const days = ii.filter((i) => hit("stop", i)).map((i) => R.p100day.stop[i]);
    groups.push({
      label, kind, n: ii.length, R0med: quantiles(ii.map((i) => R.R0[i])).med,
      pStop: ii.filter((i) => hit("stop", i)).length / ii.length,
      pKeep: ii.filter((i) => hit("keep", i)).length / ii.length,
      arrive: days.length >= 3 ? quantiles(days).med : null,
      stop: quantiles(ii.map((i) => R.total.stop[i])).med,
      keep: quantiles(ii.map((i) => R.total.keep[i])).med,
      diff: quantiles(ii.map((i) => R.total.stop[i] - R.total.keep[i])).med,
    });
  };
  add("All runs", "all", () => true);
  // both quantities vary continuously across the fitted runs, so the groups are thirds of the runs
  const third = (v) => { const srt = [...v].sort((x, y) => x - y); return [srt[Math.floor(srt.length / 3)], srt[Math.floor((2 * srt.length) / 3)]]; };
  // the immunity groups are the same thirds of the fitted worlds as the explorer control (weighted, by R today)
  const range = (k) => { const v = idx.filter((i) => R.band[i] === k).map((i) => R.reff[i]); return v.length ? [Math.min(...v), Math.max(...v)] : [0, 0]; };
  const r1 = (v) => (v >= 10 ? Math.round(v) : +v.toFixed(1));
  if (new Set(R.R0).size > 2) {
    const [lo, hi] = third(R.R0);
    add(`Lower R\u2080 (under ${r1(lo)})`, "R0", (i) => R.R0[i] < lo);
    add(`Higher R\u2080 (over ${r1(hi)})`, "R0", (i) => R.R0[i] >= hi);
  }
  if (R.reff && R.band && new Set(R.reff).size > 2) {
    add(`Most immune third (R today ${range("more")[1].toFixed(2)} or lower)`, "immunity", (i) => R.band[i] === "more");
    add(`Least immune third (R today ${range("less")[0].toFixed(2)} or higher)`, "immunity", (i) => R.band[i] === "less");
  }
  return groups;
}

// ------------------------------------------------------------------ this setting among all of them
/** measles in every setting, ordered by R today; rank by the chance of a large outbreak within two years if RI stops */
export function among(overview, iso, disease = "measles") {
  const rows = overview.rows.filter((r) => r.disease === disease).map((r) => ({
    iso: r.iso, name: r.name, reff: r.reff, pAbove: r.pReffAbove1,
    pStop: r.pOutbreak.stop[Math.min(1, r.pOutbreak.stop.length - 1)], pKeep: r.pOutbreak.keep[Math.min(1, r.pOutbreak.keep.length - 1)],
    sel: r.iso === iso,
  })).sort((a, b) => b.reff.med - a.reff.med);
  const me = rows.find((r) => r.sel);
  if (!me) return { rows, me: null, n: rows.length };
  const eps = 1e-9;
  return {
    rows, me, n: rows.length,
    rank: rows.filter((r) => r.pStop > me.pStop + eps).length + 1,
    tied: rows.filter((r) => Math.abs(r.pStop - me.pStop) <= eps).length - 1,
    rankR: rows.indexOf(me) + 1,
  };
}

// ------------------------------------------------------------------ diphtheria and pertussis: experimental
const WHY = {
  diphtheria: (uk) => `The model has no booster doses and counts every infection, including symptomless carriage in vaccinated people, so it can suggest spread where disease is not seen${uk ? ` (it gives the United Kingdom an R of ${nice(uk.lo, 2)} to ${nice(uk.hi, 2)})` : ""}. Read it for the effect of lost primary doses on young children.`,
  pertussis: () => "Pertussis circulates everywhere, mostly as mild repeat infections in older children and adults, so more than 1 in 100 people are infected every year in every scenario and the large-outbreak measure means nothing. What vaccination changes is infection in young children.",
};
export function experimental(meta, data, overview) {
  return meta.diseases.filter((dm) => dm.id !== "measles" && data.diseases[dm.id]).map((dm) => {
    const d = data.diseases[dm.id];
    const R = d.runs;
    const uk = overview.rows.find((r) => r.iso === "GBR" && r.disease === dm.id)?.reff;
    return {
      id: dm.id, label: dm.label, color: DISEASE_COLOR[dm.id], d,
      reff: d.now.reff, pA: d.now.pReffAbove1,
      u5keep: d.scenarios.keep.under5, u5stop: d.scenarios.stop.under5, u5diff: d.contrasts.stop_vs_keep.under5,
      pMoreU5: R.under5.stop.filter((v, i) => v > R.under5.keep[i]).length / R.under5.stop.length,
      why: (WHY[dm.id] ?? (() => "Not benchmarked."))(uk),
    };
  });
}
