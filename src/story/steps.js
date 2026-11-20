// The story's steps. storyState(step, D) returns a declarative description of the sticky figure for that step:
// { title, legend, read, caption, table, draw(el) }. D holds the loaded data (see loadStoryData). Numbers in the step
// text come from facts(D), so nothing quoted on the page is typed in by hand (the HTML only carries no-JS fallbacks).
import { compact, int, pct, nice, signed, SCENARIO, AGE_GROUPS, MINUS, loadCountry, loadContext, loadOverview, loadMeta } from "../common.js";
import { drawChart, tipHTML, css } from "../charts.js";
import { drawBarChart, drawDotPlot, tipRows } from "./bars.js";

export const ISO = "PSE";
export const DISEASE = "measles";
const DIS = ["measles", "diphtheria", "pertussis"];
const DIS_LABEL = { measles: "Measles", diphtheria: "Diphtheria", pertussis: "Pertussis" };
const DIS_COLOR = { measles: "--cat-1", diphtheria: "--cat-2", pertussis: "--cat-3" };
const SHORT_NAME = { COD: "DR Congo" };
const NARROW_NAME = { COD: "DR Congo", PNG: "Papua N. Guinea", GBR: "United Kingdom" };
const PROSE_NAME = { GBR: "the United Kingdom", COD: "the Democratic Republic of the Congo" };
const prose = (r) => PROSE_NAME[r.iso] ?? r.name;

export async function loadStoryData() {
  const [pse, ctx, ov, meta] = await Promise.all([loadCountry(ISO), loadContext(ISO), loadOverview(), loadMeta()]);
  return { pse, ctx, ov, meta, m: pse.diseases[DISEASE] };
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
/** p significant figures, millions in words: words(1588000, 3) = "1.59 million", words(530500) = "531,000" */
export function words(v, p = 3) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v < 0 ? MINUS : "")}${(+(a / 1e6).toPrecision(p)).toLocaleString("en-GB")} million`;
  return sig(v, p);
}
const pc1 = (v) => `${(100 * v).toFixed(1)}%`;
const ci = (q, n = 3) => `95% interval ${sig(q.lo, n)} to ${sig(q.hi, n)}`;
const weekX = (w) => (7 * w + 7) / 365; // week w covers days 7w+1..7w+7; plot at its end, in years
const stepX = (i) => (28 * i) / 365; // reff / susc / vacc series: every 4 weeks from day 0
const ribbon = () => parseFloat(css("--ribbon-alpha")) || 0.16;
const narrowEl = (el) => el.clientWidth < 560;

function xYears(end, el) {
  const narrow = narrowEl(el);
  return {
    start: 0, end, count: end <= 2 ? 5 : 6, label: narrow ? "" : "Time since the start of the crisis",
    format: (v) => {
      if (Math.abs(v * 12 - Math.round(v * 12)) > 1e-6) return "";
      if (v === 0) return "0";
      if (Number.isInteger(Math.round(v * 1e6) / 1e6)) return narrow ? `${Math.round(v)}y` : `${Math.round(v)} yr`;
      return narrow ? `${Math.round(v * 12)}m` : `${Math.round(v * 12)} mo`;
    },
  };
}

// ------------------------------------------------------------------ facts used in the step text
export function facts(D) {
  const { m, ctx, ov, pse } = D;
  const S = m.scenarios, C = m.contrasts;
  const cov = ctx.coverage.MCV1;
  const lastI = cov.year.length - 1;
  const prev10 = cov.coverage.slice(Math.max(0, lastI - 10), lastI);
  const cases = ctx.cases.measles;
  let maxI = 0;
  cases.cases.forEach((c, i) => { if ((c ?? -1) > (cases.cases[maxI] ?? -1)) maxI = i; });
  const peakOf = (inc, from = 0, to = inc.med.length) => {
    let k = from;
    for (let i = from; i < to; i++) if (inc.med[i] > inc.med[k]) k = i;
    return k;
  };
  const pk = { keep: peakOf(S.keep.inc), stop: peakOf(S.stop.inc) };
  const pk2 = peakOf(S.stop.inc, 104);
  const others = ["diphtheria", "pertussis"].map((d) => pse.diseases[d]);
  const rows = ov.rows.filter((r) => r.extraStopPer100k?.med != null);
  const top = rows.reduce((a, b) => (b.extraStopPer100k.med > a.extraStopPer100k.med ? b : a));
  const low = rows.reduce((a, b) => (b.extraStopPer100k.med < a.extraStopPer100k.med ? b : a));
  const pseRow = rows.find((r) => r.iso === ISO && r.disease === DISEASE);
  const rank = [...rows].sort((a, b) => b.extraStopPer100k.med - a.extraStopPer100k.med).indexOf(pseRow) + 1;
  const yr = (s, i) => S[s].yearly[i].med;
  const u5ratio = S.stop.under5.med / S.keep.under5.med;
  return {
    "n-settings": String(D.meta.countries.length),
    "n-diseases": String(D.meta.diseases.length),
    "n-runs": String(pse.runs),
    "n-intro": String(pse.introduced?.[0]?.n ?? 10),
    "n-years": String(pse.years),
    "cov-decade": `${Math.round(prev10.reduce((a, b) => a + b, 0) / prev10.length)}%`,
    "cov-decade-from": String(cov.year[Math.max(0, lastI - 10)]),
    "cov-decade-to": String(cov.year[lastI - 1]),
    "cov-last": `${cov.coverage[lastI]}%`,
    "cov-last-year": String(cov.year[lastI]),
    "cases-max": int(cases.cases[maxI]),
    "cases-max-year": String(cases.year[maxI]),
    "eff-susc": pc1(m.effSusc),
    "eff-susc-u5": pct(m.profile[0].eff_susc),
    "threshold": pc1(m.threshold),
    "times-over": (m.effSusc / m.threshold).toFixed(1),
    "reff0": nice(S.keep.reff[0], 1),
    "r0": String(m.R0),
    "dip-susc": pct(others[0].effSusc), "dip-thr": pct(others[0].threshold), "dip-r0": String(others[0].R0),
    "per-susc": pct(others[1].effSusc), "per-thr": pc1(others[1].threshold), "per-r0": String(others[1].R0),
    "drift-keep": pct(m.nointro.keep.susc.at(-1)),
    "drift-half": pct(m.nointro.half.susc.at(-1)),
    "drift-stop": pct(m.nointro.stop.susc.at(-1)),
    "reff5-stop": nice(m.nointro.stop.reff.at(-1), 1),
    "first100": `${Math.round(S.keep.first100.med)} days`,
    "peak-when": `${Math.round(weekX(pk.keep) * 12)} months`,
    "peak-lo": sig(Math.min(S.keep.inc.med[pk.keep], S.stop.inc.med[pk.stop]), 2),
    "peak-hi": sig(Math.max(S.keep.inc.med[pk.keep], S.stop.inc.med[pk.stop]), 2),
    "y1-keep": words(yr("keep", 0), 2),
    "y1-stop": words(yr("stop", 0), 2),
    "y1-diff-pct": `${Math.round((100 * C.stop_vs_keep.yearly[0].med) / yr("keep", 0))}%`,
    "peak2-stop": sig(S.stop.inc.med[pk2], 2),
    "peak2-when": `${(weekX(pk2)).toFixed(1)} years`,
    "y4-stop": sig(yr("stop", 3), 2),
    "y4-keep": sig(yr("keep", 3), 2),
    "y5-keep": sig(yr("keep", 4), 2),
    "u5-keep": sig(S.keep.under5.med, 2),
    "u5-stop": sig(S.stop.under5.med, 2),
    "u5-extra": sig(C.stop_vs_keep.under5.med, 2),
    "u5-ci": ci(C.stop_vs_keep.under5),
    "u5-ratio": u5ratio.toFixed(1),
    "total-keep": words(S.keep.total.med, 3),
    "total-stop": words(S.stop.total.med, 3),
    "extra-total": sig(C.stop_vs_keep.total.med, 2),
    "extra-ci": ci(C.stop_vs_keep.total),
    "extra-half": sig(C.half_vs_keep.total.med, 2),
    "extra-y4": sig(C.stop_vs_keep.yearly[3].med, 2),
    "extra-y5": sig(C.stop_vs_keep.yearly[4].med, 2),
    "top-per100k": sig(top.extraStopPer100k.med, 2),
    "top-what": `${DIS_LABEL[top.disease].toLowerCase()} in ${prose(top)}`,
    "low-per100k": sig(low.extraStopPer100k.med, 2),
    "low-what": `${DIS_LABEL[low.disease].toLowerCase()} in ${prose(low)}`,
    "pse-per100k": sig(pseRow.extraStopPer100k.med, 2),
    "pse-rank": String(rank),
    "n-rows": String(rows.length),
  };
}

// ------------------------------------------------------------------ helpers for the weekly-infection charts
function weekly(D, keys, end, el, { bands = true, labels = false } = {}) {
  const S = D.m.scenarios;
  const nW = Math.min(S.keep.inc.med.length, Math.round((end * 365) / 7));
  const pts = (k, q) => S[k].inc[q].slice(0, nW).map((y, w) => ({ x: weekX(w), y }));
  const series = keys.map((k) => ({
    name: k, label: labels ? SCENARIO[k].short : undefined, color: SCENARIO[k].color, dash: SCENARIO[k].dash, width: k === "keep" ? 2 : 2.25,
    points: pts(k, "med"),
  }));
  const band = bands ? keys.map((k) => ({ color: SCENARIO[k].color, opacity: ribbon(), points: S[k].inc.med.slice(0, nW).map((_, w) => ({ x: weekX(w), lo: S[k].inc.lo[w], hi: S[k].inc.hi[w] })) })) : [];
  const tooltip = ({ x }) => {
    const w = Math.max(0, Math.min(nW - 1, Math.round((x * 365 - 7) / 7)));
    return tipHTML(`Week ${w + 1} (days ${7 * w + 1}–${7 * w + 7})`, keys.map((k) => ({
      label: SCENARIO[k].short, color: SCENARIO[k].color,
      value: bands ? `${compact(S[k].inc.med[w])} (${compact(S[k].inc.lo[w])}–${compact(S[k].inc.hi[w])})` : compact(S[k].inc.med[w]),
    })));
  };
  const top = Math.max(...keys.flatMap((k) => S[k].inc[bands ? "hi" : "med"].slice(0, nW)));
  return {
    spec: { series, bands: band, x: xYears(end, el), y: { start: 0, end: top * 1.06, format: (v) => compact(v, 2) }, tooltip, directLabels: labels, rightMargin: 96, leftMargin: 56 },
    table: {
      caption: `New measles infections per week, ${D.pse.name}: median and 95% interval over ${D.pse.runs} runs`,
      columns: [{ key: "w", label: "Week" }, ...keys.flatMap((k) => [
        { key: `${k}m`, label: `${SCENARIO[k].short}: median`, format: int },
        ...(bands ? [{ key: `${k}l`, label: "2.5%", format: int }, { key: `${k}h`, label: "97.5%", format: int }] : []),
      ])],
      rows: Array.from({ length: Math.ceil(nW / 4) }, (_, j) => {
        const w = j * 4;
        const r = { w: w + 1 };
        keys.forEach((k) => { r[`${k}m`] = S[k].inc.med[w]; r[`${k}l`] = S[k].inc.lo[w]; r[`${k}h`] = S[k].inc.hi[w]; });
        return r;
      }),
      note: "Every fourth week shown.",
    },
  };
}
const legendFor = (keys, withBand = true) => [
  ...keys.map((k) => ({ label: SCENARIO[k].label, color: SCENARIO[k].color, kind: SCENARIO[k].dash ? "dash" : "line" })),
  ...(withBand ? [{ label: "95% of runs", color: "--sc-baseline", kind: "band" }] : []),
];

// ------------------------------------------------------------------ the steps
export const STEPS = ["history", "immunity", "threshold", "drift", "spark", "resurgence", "ages", "value", "settings", "explore"];

export function storyState(step, D) {
  const { m, pse, ctx } = D;
  const S = m.scenarios, C = m.contrasts;
  const place = pse.name;
  switch (step) {
    // ---------------------------------------------------------------- 1. the history
    case "history": {
      const cov = ctx.coverage, cases = ctx.cases.measles;
      const yrs = [];
      for (let y = 1990; y <= 2023; y++) yrs.push(y);
      const ser = (k) => cov[k].year.map((y, i) => ({ x: y, y: cov[k].coverage[i] }));
      const caseBy = Object.fromEntries(cases.year.map((y, i) => [y, cases.cases[i]]));
      return {
        title: `Measles vaccine coverage and reported cases, ${place}`,
        legend: [
          { label: "First dose (MCV1)", color: "--st-cov-1", kind: "line" },
          { label: "Second dose (MCV2)", color: "--st-cov-2", kind: "dash" },
          { label: "Reported measles cases", color: "--cat-1", kind: "box" },
        ],
        read: "Top: the share of children vaccinated each year (WHO/UNICEF estimates). Bottom: measles cases reported to WHO; gaps are years with no report.",
        caption: `Coverage stayed high for two decades, then fell in ${cov.MCV1.year.at(-1)}.`,
        layer: "hist",
        panels: ["Vaccine coverage, % of children (axis from 50%)", "Reported measles cases per year"],
        draw({ top, bottom: bot }) {
          const L = 56, R = 18;
          drawChart(top, {
            series: [
              { name: "MCV1", color: "--st-cov-1", points: ser("MCV1"), width: 2.25 },
              { name: "MCV2", color: "--st-cov-2", points: ser("MCV2"), dash: "6 4" },
            ],
            hlines: [{ y: 95, label: "95%", anchor: "start", dy: 14 }],
            x: { start: 1989.5, end: 2023.5, count: 7, format: (v) => (Number.isInteger(v) && v % 5 === 0 ? String(v) : "") },
            y: { start: 50, end: 100, count: 5, format: (v) => `${v}%` },
            leftMargin: L,
            tooltip: ({ x }) => {
              const y = Math.round(x);
              const g = (k) => { const i = cov[k].year.indexOf(y); return i < 0 ? "–" : `${cov[k].coverage[i]}%`; };
              return tipHTML(String(y), [{ label: "MCV1", color: "--st-cov-1", value: g("MCV1") }, { label: "MCV2", color: "--st-cov-2", value: g("MCV2") }]);
            },
          });
          const cy = yrs.map((y) => y);
          drawBarChart(bot, {
            orient: "v", categories: cy, barShare: 0.62,
            series: [{ label: "Reported cases", color: "--cat-1", values: cy.map((y) => caseBy[y] ?? null) }],
            format: (v) => compact(v, 2), margin: { l: L, r: R, t: 14, b: 26 },
            catFormat: (y) => (y % 5 === 0 ? String(y) : ""), labelEvery: 1,
            valueLabels: (v) => (v >= 200 ? int(v) : null),
            tooltip: (i) => tipRows(String(cy[i]), [{ label: "Reported cases", color: "--cat-1", value: caseBy[cy[i]] == null ? "no report" : int(caseBy[cy[i]]) }]),
          });
        },
        table: {
          caption: `Measles vaccine coverage (WHO/UNICEF, %) and reported measles cases (WHO), ${place}`,
          columns: [{ key: "y", label: "Year" }, { key: "c1", label: "MCV1 coverage (%)" }, { key: "c2", label: "MCV2 coverage (%)" }, { key: "cs", label: "Reported cases", format: (v) => (v == null ? "–" : int(v)) }],
          rows: yrs.filter((y) => y >= cov.MCV1.year[0]).map((y) => {
            const g = (k) => { const i = cov[k].year.indexOf(y); return i < 0 ? "–" : cov[k].coverage[i]; };
            return { y, c1: g("MCV1"), c2: g("MCV2"), cs: caseBy[y] };
          }),
        },
      };
    }
    // ---------------------------------------------------------------- 2. immunity today by age
    case "immunity": {
      const P = m.profile;
      const tot = P.map((p) => p.s_unvacc + p.s_vacc + p.r_unvacc + p.r_vacc);
      const share = (k) => P.map((p, i) => (100 * p[k]) / tot[i]);
      const series = [
        { key: "s_unvacc", label: "Not vaccinated, never infected", color: "--imm-susceptible" },
        { key: "s_vacc", label: "Vaccinated", color: "--imm-vaccine" },
        { key: "r_vacc", label: "Vaccinated and previously infected", color: "--imm-both" },
        { key: "r_unvacc", label: "Previously infected", color: "--imm-infection" },
      ].map((s) => ({ ...s, values: share(s.key) }));
      const eff = P.map((p) => 100 * p.eff_susc);
      return {
        title: `Immunity to measles by age at the start, ${place}`,
        legend: [...series.map((s) => ({ label: s.label, color: s.color, kind: "box" })), { label: "Effectively susceptible", color: "--chart-threshold", kind: "line" }],
        read: "Each bar is one age group, split by vaccination and infection history (100% = everyone in that age group). The short line across each bar marks the share effectively susceptible, counting vaccinated people as partly protected.",
        caption: `Reconstructed immunity at the start of the crisis. ${pc1(m.effSusc)} of the whole population is effectively susceptible.`,
        layer: "svg",
        draw(el) {
          drawBarChart(el, {
            orient: "v", stacked: true, categories: AGE_GROUPS, series, domain: [0, 100], ticks: [0, 25, 50, 75, 100],
            format: (v) => `${v}%`, axisLabel: "Age group (years)",
            markers: [{ values: eff, color: "--chart-threshold", width: 2.5 }],
            margin: { l: 48, r: 8, t: 16, b: 46 }, emphasis: [0],
            tooltip: (i) => tipRows(`Ages ${AGE_GROUPS[i]} · ${sig(tot[i], 2)} people`, [
              ...series.map((s) => ({ label: s.label, color: s.color, value: `${s.values[i].toFixed(1)}%` })),
              { label: "Effectively susceptible", color: "--chart-threshold", value: `${eff[i].toFixed(1)}%` },
            ]),
          });
        },
        table: {
          caption: `Immunity to measles by age at the start (% of each age group), ${place}`,
          columns: [{ key: "a", label: "Age group" }, ...series.map((s) => ({ key: s.key, label: s.label, format: (v) => v.toFixed(1) })), { key: "e", label: "Effectively susceptible", format: (v) => v.toFixed(1) }, { key: "n", label: "People", format: int }],
          rows: AGE_GROUPS.map((a, i) => ({ a, ...Object.fromEntries(series.map((s) => [s.key, s.values[i]])), e: eff[i], n: tot[i] })),
        },
      };
    }
    // ---------------------------------------------------------------- 3. above the threshold
    case "threshold": {
      const vals = DIS.map((d) => 100 * pse.diseases[d].effSusc);
      const thr = DIS.map((d) => 100 * pse.diseases[d].threshold);
      return {
        title: `Effective susceptibility and the outbreak threshold, ${place}`,
        legend: [
          ...DIS.map((d) => ({ label: DIS_LABEL[d], color: DIS_COLOR[d], kind: "box" })),
          { label: "Threshold, 1/R0", color: "--chart-threshold", kind: "dash" },
        ],
        read: "Bars are the share of the whole population effectively susceptible at the start. The dashed line on each bar is the rough outbreak threshold, 1/R0. A bar that reaches past its line means an introduction can spread.",
        caption: "All three diseases start above their thresholds in this reconstruction.",
        layer: "svg",
        draw(el) {
          drawBarChart(el, {
            orient: "h", categories: DIS, barShare: 0.46,
            catFormat: (d) => `${DIS_LABEL[d]} (R0 ${pse.diseases[d].R0})`,
            series: [{ label: "Effectively susceptible", values: vals, colors: DIS.map((d) => DIS_COLOR[d]) }],
            domain: [0, 100], ticks: [0, 20, 40, 60, 80, 100], format: (v) => `${v}%`,
            valueLabels: (v) => `${v.toFixed(1)}%`,
            markers: [{ values: thr, dash: "4 3", width: 2, labelText: (v) => `1/R0 = ${v.toFixed(1)}%` }],
            margin: { l: narrowEl(el) ? 112 : 150, r: 56, t: 30, b: 30 },
            tooltip: (i) => {
              const dd = pse.diseases[DIS[i]];
              return tipRows(DIS_LABEL[DIS[i]], [
                { label: "Effectively susceptible", color: DIS_COLOR[DIS[i]], value: pc1(dd.effSusc) },
                { label: "Threshold (1/R0)", color: "--chart-threshold", value: pc1(dd.threshold) },
                { label: "Reff at the start", color: "--text-muted", value: nice(dd.scenarios.keep.reff[0], 1) },
              ]);
            },
          });
        },
        table: {
          caption: `Effective susceptibility at the start and the threshold 1/R0, ${place}`,
          columns: [{ key: "d", label: "Disease" }, { key: "r0", label: "R0" }, { key: "s", label: "Effectively susceptible (%)", format: (v) => v.toFixed(1) }, { key: "t", label: "Threshold 1/R0 (%)", format: (v) => v.toFixed(1) }, { key: "re", label: "Reff at the start", format: (v) => nice(v, 2) }],
          rows: DIS.map((d, i) => ({ d: DIS_LABEL[d], r0: pse.diseases[d].R0, s: vals[i], t: thr[i], re: pse.diseases[d].scenarios.keep.reff[0] })),
        },
      };
    }
    // ---------------------------------------------------------------- 4. the gap widens (no introduction)
    case "drift": {
      const N = m.nointro;
      const keys = ["keep", "half", "stop"];
      const series = keys.map((k) => ({
        name: k, label: `${SCENARIO[k].short} ${pct(N[k].susc.at(-1))}`, color: SCENARIO[k].color, dash: SCENARIO[k].dash, width: 2.25,
        points: N[k].susc.map((v, i) => ({ x: stepX(i), y: 100 * v })),
      }));
      return {
        title: `Effective susceptibility to measles with no outbreak, ${place}`,
        legend: [...legendFor(keys, false), { label: "Threshold, 1/R0", color: "--chart-threshold", kind: "dash" }],
        read: "Each line is the share of the population effectively susceptible to measles, if no infection is ever introduced, under each future for routine immunisation. The dashed line is the outbreak threshold.",
        caption: "Without vaccination, every new birth cohort adds to the gap.",
        layer: "line",
        draw(el) {
          drawChart(el, {
            series, x: xYears(5, el), y: { start: 0, end: 35, count: 7, format: (v) => `${v}%` },
            hlines: [{ y: 100 * m.threshold, label: `Threshold 1/R0 = ${pc1(m.threshold)}`, anchor: "start", dy: -6 }],
            directLabels: true, rightMargin: 104, leftMargin: 56,
            tooltip: ({ x }) => {
              const i = Math.max(0, Math.min(N.keep.susc.length - 1, Math.round((x * 365) / 28)));
              return tipHTML(`Day ${28 * i}`, keys.map((k) => ({ label: SCENARIO[k].short, color: SCENARIO[k].color, value: `${(100 * N[k].susc[i]).toFixed(1)}% · Reff ${N[k].reff[i].toFixed(2)}` })));
            },
          });
        },
        table: {
          caption: `Effective susceptibility (%) and effective reproduction number with no introduction, ${place}, every 12 weeks`,
          columns: [{ key: "d", label: "Day" }, ...keys.flatMap((k) => [{ key: `${k}s`, label: `${SCENARIO[k].short}: susceptible (%)`, format: (v) => v.toFixed(1) }, { key: `${k}r`, label: "Reff", format: (v) => v.toFixed(2) }])],
          rows: N.keep.susc.map((_, i) => i).filter((i) => i % 3 === 0 || i === N.keep.susc.length - 1).map((i) => ({ d: 28 * i, ...Object.fromEntries(keys.flatMap((k) => [[`${k}s`, 100 * N[k].susc[i]], [`${k}r`, N[k].reff[i]]])) })),
        },
      };
    }
    // ---------------------------------------------------------------- 5. one spark: the first two years
    case "spark": {
      const keys = ["keep", "stop"];
      let w;
      return {
        title: `New measles infections per week, first two years, ${place}`,
        legend: legendFor(keys),
        read: `Lines are the median of ${pse.runs} model runs; shaded bands hold 95% of runs. ${pse.introduced?.[0]?.n ?? 10} infections are introduced on day 0.`,
        caption: "In the first two years the two futures are almost the same.",
        layer: "line",
        draw(el) {
          w = weekly(D, keys, 2, el);
          const d100 = S.keep.first100.med;
          w.spec.vlines = [{ x: d100 / 365, label: `100 infections by day ${Math.round(d100)}`, dy: 14 }];
          drawChart(el, w.spec);
        },
        get table() { return weekly(D, keys, 2, { clientWidth: 800 }).table; },
      };
    }
    // ---------------------------------------------------------------- 6. the resurgence: five years
    case "resurgence": {
      const keys = ["keep", "stop"];
      return {
        title: `New measles infections per week over five years, ${place}`,
        legend: legendFor(keys),
        read: `Lines are the median of ${pse.runs} model runs; shaded bands hold 95% of runs. The shaded year is when the extra infections from stopping vaccination arrive.`,
        caption: "Stopping vaccination brings a second wave forward into year 4.",
        layer: "line",
        draw(el) {
          const w = weekly(D, keys, 5, el, { labels: true });
          w.spec.spans = [{ from: 3, to: 4, label: narrowEl(el) ? "Year 4" : "Year 4: resurgence", color: "--chart-band-neutral" }];
          drawChart(el, w.spec);
        },
        get table() { return weekly(D, keys, 5, { clientWidth: 800 }).table; },
      };
    }
    // ---------------------------------------------------------------- 7. who bears it
    case "ages": {
      const keys = ["keep", "stop"];
      const ratio = S.stop.byAge[0] / S.keep.byAge[0];
      return {
        title: `Measles infections by age over five years, ${place}`,
        legend: keys.map((k) => ({ label: SCENARIO[k].label, color: SCENARIO[k].color, kind: "box" })),
        read: `Bars are the median number of infections in each age group over five years, across ${pse.runs} runs. Each pair compares the two futures.`,
        caption: `Infections in under-5s rise ${ratio.toFixed(1)}-fold when routine immunisation stops.`,
        layer: "svg",
        draw(el) {
          drawBarChart(el, {
            orient: "v", categories: AGE_GROUPS, barShare: 0.82,
            series: keys.map((k) => ({ label: SCENARIO[k].short, color: SCENARIO[k].color, values: S[k].byAge })),
            format: (v) => compact(v, 2), axisLabel: "Age group (years)", margin: { l: 52, r: 8, t: 30, b: 46 },
            bands: [{ from: 0, to: 0, label: `×${ratio.toFixed(1)}` }], emphasis: [0],
            tooltip: (i) => tipRows(`Ages ${AGE_GROUPS[i]}`, [
              ...keys.map((k) => ({ label: SCENARIO[k].short, color: SCENARIO[k].color, value: compact(S[k].byAge[i]) })),
              { label: "Difference", color: "--text-muted", value: signed(S.stop.byAge[i] - S.keep.byAge[i]) },
            ]),
          });
        },
        table: {
          caption: `Measles infections by age group over five years (median of ${pse.runs} runs), ${place}`,
          columns: [{ key: "a", label: "Age group" }, { key: "k", label: SCENARIO.keep.short, format: int }, { key: "s", label: SCENARIO.stop.short, format: int }, { key: "d", label: "Difference", format: (v) => signed(v, int) }],
          rows: AGE_GROUPS.map((a, i) => ({ a, k: S.keep.byAge[i], s: S.stop.byAge[i], d: S.stop.byAge[i] - S.keep.byAge[i] })),
        },
      };
    }
    // ---------------------------------------------------------------- 8. what keeping vaccination going is worth
    case "value": {
      const yrs = ["Year 1", "Year 2", "Year 3", "Year 4", "Year 5"];
      const cs = [{ k: "stop", c: C.stop_vs_keep }, { k: "half", c: C.half_vs_keep }];
      const maxAbs = Math.max(...cs.flatMap(({ c }) => c.yearly.map((q) => Math.abs(q.med))));
      return {
        title: `Extra measles infections each year, against vaccination maintained, ${place}`,
        legend: [
          { label: "Stopped, minus maintained", color: SCENARIO.stop.color, kind: "box" },
          { label: "Halved, minus maintained", color: SCENARIO.half.color, kind: "box" },
          { label: "95% interval", color: "--chart-ink", kind: "line" },
        ],
        read: "Bars are the median difference in infections per year against keeping vaccination at its pre-crisis level, compared run by run on the same random numbers. Whiskers hold 95% of runs. Below zero means fewer infections than with vaccination maintained.",
        caption: `Over five years, stopping adds ${sig(C.stop_vs_keep.total.med, 2)} infections (${ci(C.stop_vs_keep.total)}).`,
        layer: "svg",
        draw(el) {
          drawBarChart(el, {
            orient: "v", categories: yrs, barShare: 0.6,
            series: cs.map(({ k, c }) => ({ label: SCENARIO[k].short, color: SCENARIO[k].color, values: c.yearly.map((q) => q.med), lo: c.yearly.map((q) => q.lo), hi: c.yearly.map((q) => q.hi) })),
            format: (v) => (v === 0 ? "0" : signed(v, (x) => compact(x, 2))), margin: { l: 56, r: 8, t: 22, b: 30 },
            valueLabels: (v) => (Math.abs(v) > 0.12 * maxAbs ? signed(v, (x) => compact(x, 2)) : null),
            tooltip: (i) => tipRows(yrs[i], cs.map(({ k, c }) => ({ label: `${SCENARIO[k].short} − maintained`, color: SCENARIO[k].color, value: signed(c.yearly[i].med), sub: `95% interval ${signed(c.yearly[i].lo)} to ${signed(c.yearly[i].hi)}` }))),
          });
        },
        table: {
          caption: `Extra measles infections per year compared with pre-crisis vaccination maintained (paired median and 95% interval), ${place}`,
          columns: [{ key: "y", label: "Year" }, ...cs.flatMap(({ k }) => [{ key: `${k}m`, label: `${SCENARIO[k].short} − maintained`, format: (v) => signed(v, int) }, { key: `${k}i`, label: "95% interval" }])],
          rows: [...yrs.map((y, i) => ({ y, ...Object.fromEntries(cs.flatMap(({ k, c }) => [[`${k}m`, c.yearly[i].med], [`${k}i`, `${signed(c.yearly[i].lo, int)} to ${signed(c.yearly[i].hi, int)}`]])) })),
            { y: "Five years", ...Object.fromEntries(cs.flatMap(({ k, c }) => [[`${k}m`, c.total.med], [`${k}i`, `${signed(c.total.lo, int)} to ${signed(c.total.hi, int)}`]])) }],
        },
      };
    }
    // ---------------------------------------------------------------- 9. across the 13 settings
    case "settings": {
      const rows = D.ov.rows;
      const isos = [...new Set(rows.map((r) => r.iso))];
      const get = (iso, d) => rows.find((r) => r.iso === iso && r.disease === d);
      const score = (iso) => DIS.reduce((a, d) => a + (get(iso, d)?.extraStopPer100k?.med ?? 0), 0);
      isos.sort((a, b) => score(b) - score(a));
      const name = (iso) => rows.find((r) => r.iso === iso).name;
      return {
        title: "Extra infections when routine immunisation stops, all settings",
        legend: DIS.map((d) => ({ label: DIS_LABEL[d], color: DIS_COLOR[d], kind: "dot" })),
        read: "Each row is one setting; each dot is one disease: the median extra infections per 100,000 people over five years if routine immunisation stops, compared with keeping it at pre-crisis levels. Lines behind the dots hold 95% of runs. Settings are ordered by the three diseases together.",
        caption: `${place} measles ranks ${facts(D)["pse-rank"]} of ${facts(D)["n-rows"]} setting–disease pairs.`,
        layer: "svg",
        draw(el) {
          drawDotPlot(el, {
            categories: isos, emphasis: [isos.indexOf(ISO)],
            catFormat: (iso, i, narrow) => (narrow ? NARROW_NAME[iso] : SHORT_NAME[iso]) ?? name(iso),
            series: DIS.map((d) => ({ label: DIS_LABEL[d], color: DIS_COLOR[d], values: isos.map((i) => get(i, d)?.extraStopPer100k?.med ?? null), lo: isos.map((i) => get(i, d)?.extraStopPer100k?.lo ?? null), hi: isos.map((i) => get(i, d)?.extraStopPer100k?.hi ?? null) })),
            format: (v) => compact(v, 2), axisLabel: "Extra infections per 100,000 people over five years",
            tooltip: (i) => tipRows(name(isos[i]), DIS.map((d) => {
              const q = get(isos[i], d)?.extraStopPer100k;
              return { label: DIS_LABEL[d], color: DIS_COLOR[d], value: q ? `${signed(q.med)} per 100k` : "–", sub: q ? `95% interval ${sig(q.lo, 3)} to ${sig(q.hi, 3)}` : "" };
            })),
          });
        },
        table: {
          caption: "Extra infections per 100,000 people over five years if routine immunisation stops (median and 95% interval)",
          columns: [{ key: "n", label: "Setting" }, ...DIS.flatMap((d) => [{ key: d, label: DIS_LABEL[d], format: (v) => (v == null ? "–" : int(v)) }, { key: `${d}i`, label: "95% interval" }])],
          rows: isos.map((iso) => ({ n: name(iso), ...Object.fromEntries(DIS.flatMap((d) => { const q = get(iso, d)?.extraStopPer100k; return [[d, q?.med], [`${d}i`, q ? `${int(q.lo)} to ${int(q.hi)}` : "–"]]; })) })),
        },
      };
    }
    // ---------------------------------------------------------------- 10. over to the explorer
    case "explore": {
      const keys = ["keep", "half", "stop"];
      return {
        title: `Three futures for measles, ${place}: the explorer's starting point`,
        legend: legendFor(keys, false),
        read: `Lines are the median of ${pse.runs} runs for each future for routine immunisation. In the explorer you can change every input and the model reruns in your browser.`,
        caption: "Weekly infections over five years under the three futures.",
        layer: "line",
        draw(el) { drawChart(el, weekly(D, keys, 5, el, { bands: false, labels: true }).spec); },
        get table() { return weekly(D, keys, 5, { clientWidth: 800 }, { bands: false }).table; },
      };
    }
    default: return null;
  }
}
