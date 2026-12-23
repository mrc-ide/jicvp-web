// The story's figures. storyState(step, D) describes the sticky figure for one step:
// { title, legend, read, caption, table, layer ("line" | "svg" | "duo" | "html"), panels, split, draw(el) }.
// D is one setting and disease, from loadStory(); the step text comes from storyText() in text.js, so nothing quoted
// on the page is typed in by hand.
//
// Rules the charts follow (src/charts.js): one value axis, labels on the marks where they fit, a quiet grid, ranges
// before single numbers, colour follows the thing drawn (the three futures, the three diseases, the immunity states).
import { ageLabels, ageWords } from "../ages.js";
import { compact, int, pct, esc, nice, DISEASE_COLOR, loadCountry, loadContext, loadOverview, loadMeta, loadWorlds, getJSON } from "../common.js";
import { drawChart, forgetChart, tipHTML, css } from "../charts.js";
import { R0_RANGE } from "../summary.js";
import { alpha, drawBarChart, drawRowChart, isDense, niceTicks, tipRows } from "./bars.js";
import { PAPER, SHORT_NAME, assemble, storyText, cap, likely, median, quantile, ofRuns, pc1, r1, r2, sig, sweepFlat, sweepSaturated, threeFutures, vaccineOf, yrs } from "./text.js";

// the three futures, named as the explorer names them
export const SC = {
  keep: { label: "Routine immunisation maintained", short: "Maintained", color: "--sc-baseline" },
  half: { label: "Routine immunisation halved", short: "Halved", color: "--sc-custom", dash: "6 4" },
  stop: { label: "Routine immunisation stopped", short: "Stopped", color: "--sc-disruption" },
};
const legendLine = (k, label = SC[k].label) => ({ label, color: SC[k].color, kind: SC[k].dash ? "dash" : "line" });
// Charts name a setting exactly as the sentences beside them do (SHORT_NAME, which shortens only "DR Congo"); a label
// too long for a narrow chart's label column is wrapped onto two lines by drawRowChart, never abbreviated.
const short = (r) => SHORT_NAME[r.iso] ?? r.name;

/** load one setting and disease from the same files the explorer and briefs read, with its sentences */
export async function loadStory(iso, disease) {
  const [c, ctx, ov, meta, worlds, sweep] = await Promise.all([
    loadCountry(iso), loadContext(iso), loadOverview(), loadMeta(), loadWorlds().catch(() => null), getJSON("data/precomputed/r0_sweep.json").catch(() => null),
  ]);
  const D = assemble(iso, disease, { c, ctx, ov, meta, worlds, sweep });
  D.text = storyText(D);
  return D;
}

const weekX = (w) => (7 * w + 3.5) / 365; // week w covers days 7w+1..7w+7; plotted at its middle, in years
const ribbon = () => parseFloat(css("--ribbon-alpha")) || 0.16;
const narrowEl = (el) => el.clientWidth < 440;
const k5 = (r) => r.pOutbreak.keep.at(-1), s5 = (r) => r.pOutbreak.stop.at(-1);
function xYears(end, el, label = "Time from the start") {
  const narrow = narrowEl(el);
  return {
    start: 0, end, count: 6, label, // a phone keeps the axis title too: numbers with no units say nothing
    format: (v) => {
      const mth = Math.round(v * 12);
      if (Math.abs(v * 12 - mth) > 1e-6) return "";
      if (mth === 0) return "0";
      if (mth % 12 === 0) return narrow ? `${mth / 12}y` : `${mth / 12} yr`;
      return narrow ? `${mth}m` : `${mth} mo`;
    },
  };
}
/** share of runs with a large outbreak by each month; the year ends carry the by-year figures quoted in the text */
const chance = (sc) => sc.p100.monthly.map((p, mth) => (mth > 0 && mth % 12 === 0 ? sc.p100.byYear[mth / 12 - 1] ?? p : p));

/** the settings as row-chart rows under two headers: likely or unlikely to have a large outbreak within five years */
function grouped(D, sortBy, mark) {
  const out = [];
  for (const [isLikely, head, nhead] of [[true, "Large outbreak likely within five years, routine immunisation maintained", "Outbreak likely"], [false, "Large outbreak unlikely within five years, routine immunisation maintained", "Outbreak unlikely"]]) {
    const rows = D.rows.filter((r) => likely(r) === isLikely);
    if (!rows.length) continue;
    out.push({ header: head, narrowHeader: nhead });
    rows.sort((a, b) => sortBy(b) - sortBy(a)).forEach((r) => out.push({ label: short(r), emphasis: r.iso === D.iso, r, ...mark(r) }));
  }
  return out;
}
/** a value axis that fits the numbers plotted on it: their span, padded by 5% of it at each end, always holding `keep`
 *  (the reference value, R = 1) inside, so marks that sit almost on top of each other can still be told apart */
function fitDomain(values, keep = 1, pad = 0.05) {
  const vs = values.filter((v) => v != null && Number.isFinite(v));
  const lo = Math.min(keep, ...vs), hi = Math.max(keep, ...vs);
  const span = Math.max(hi - lo, 1e-6);
  return [lo - pad * span, hi + pad * span];
}
const rangeLegend = (dc) => [
  { label: "Middle fitted run", color: dc, kind: "dot" },
  { label: "Half of fitted runs", color: dc, kind: "thick" },
  { label: "95% of fitted runs", color: dc, kind: "thin" },
];

// ------------------------------------------------------------------ the steps, in page order
export function storyState(step, D) {
  const { m, place, dis, label, disease } = D;
  const S = m.scenarios, n = D.ov.runs, dc = DISEASE_COLOR[disease];
  switch (step) {
    // ---------------------------------------------------------------- coverage and reported cases over time
    case "conflict": {
      const V = vaccineOf(disease), cov = D.ctx.coverage, cases = D.ctx.cases[disease];
      const ser = (k) => cov[k].year.map((y, i) => ({ x: y, y: cov[k].coverage[i] })).filter((p) => p.y != null);
      const pts = [...ser(V.key), ...ser(V.second)];
      const y0 = Math.min(cov[V.key].year[0], cases.year[0]), y1 = Math.max(cov[V.key].year.at(-1), cases.year.at(-1));
      const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
      const caseBy = Object.fromEntries(cases.year.map((y, i) => [y, cases.cases[i]]));
      const ymin = Math.max(0, Math.min(50, Math.floor((Math.min(...pts.map((p) => p.y)) - 2) / 10) * 10));
      const covAt = (k, y) => { const i = cov[k].year.indexOf(y); return i < 0 || cov[k].coverage[i] == null ? null : cov[k].coverage[i]; };
      const pc = (v) => (v == null ? "–" : `${v}%`);
      const every = y1 - y0 > 30 ? 10 : 5;
      return {
        title: `${label} vaccine coverage and reported cases, ${place}`,
        legend: [
          { label: `First dose (${V.key})`, color: "--st-cov-1", kind: "line" },
          { label: `${cap(V.secondWords)} (${V.second})`, color: "--st-cov-2", kind: "dash" },
          { label: `Reported ${dis} cases`, color: dc, kind: "box" },
        ],
        read: `Top: the share of children vaccinated each year, as reported by WHO and UNICEF. Bottom: ${dis} cases reported to WHO each year; a year with no bar has no report or no cases.`,
        caption: `Sources: WHO and UNICEF coverage estimates; WHO case reports.`,
        layer: "duo", split: [5, 4],
        panels: [`Vaccine coverage, % of children${ymin > 0 ? ` (axis starts at ${ymin}%)` : ""}`, `Reported ${dis} cases per year`],
        draw({ top, bottom }) {
          const L = 56;
          drawChart(top, {
            series: [
              { name: V.key, label: V.key, color: "--st-cov-1", points: ser(V.key), width: 2.25 },
              { name: V.second, label: V.second, color: "--st-cov-2", points: ser(V.second), dash: "6 4" },
            ],
            x: { start: y0 - 0.5, end: y1 + 0.5, count: 7, format: (v) => (Number.isInteger(v) && v % every === 0 ? String(v) : "") },
            y: { start: ymin, end: 100, count: 5, format: (v) => `${Math.round(v)}%` },
            leftMargin: L,
            tooltip: ({ x }) => {
              const y = Math.round(x);
              return tipHTML(String(y), [{ label: V.key, color: "--st-cov-1", value: pc(covAt(V.key, y)) }, { label: V.second, color: "--st-cov-2", value: pc(covAt(V.second, y)) }]);
            },
          });
          drawBarChart(bottom, {
            orient: "v", categories: years, barShare: 0.62,
            series: [{ label: "Reported cases", color: dc, values: years.map((y) => caseBy[y] ?? null) }],
            format: (v) => compact(v, 2), margin: { l: L, r: 18, t: 10, b: 24 },
            catFormat: (y) => (y % every === 0 ? String(y) : ""), labelEvery: 1,
            tooltip: (i) => tipRows(String(years[i]), [{ label: "Reported cases", color: dc, value: caseBy[years[i]] == null ? "no report" : int(caseBy[years[i]]) }]),
          });
        },
        table: {
          caption: `${label} vaccine coverage (WHO and UNICEF estimates, %) and reported ${dis} cases (WHO), ${place}`,
          columns: [{ key: "y", label: "Year" }, { key: "c1", label: `${V.key} coverage (%)` }, { key: "c2", label: `${V.second} coverage (%)` }, { key: "cs", label: "Reported cases", format: (v) => (v == null ? "–" : int(v)) }],
          rows: years.map((y) => ({ y, c1: covAt(V.key, y) ?? "–", c2: covAt(V.second, y) ?? "–", cs: caseBy[y] })),
        },
      };
    }
    // ---------------------------------------------------------------- reason 1: coverage against protection
    case "coverage": {
      const V = vaccineOf(disease), T = D.text;
      const cats = [`Reported to have had a first dose (${V.key}), ${m.coverage_year}`, "Protected by vaccination today, aged 2 to 4 (model)"];
      const midCats = [`Reported first dose (${V.key}), ${m.coverage_year}`, "Protected today, aged 2 to 4 (model)"];
      const narrowCats = [`Reported ${V.key}`, "Protected, aged 2–4"];
      const vals = [100 * m.coverage[0], 100 * T.vac], colors = ["--st-cov-1", "--imm-vaccine"];
      const measles = disease === "measles";
      if (measles) {
        cats.push(`Protected by a first dose, across ${PAPER.take.of} countries (serosurvey review)`); midCats.push(`First dose protects (${PAPER.take.of} countries)`); narrowCats.push(`First dose protects`);
        vals.push(100 * PAPER.take.med); colors.push("--cat-5");
      }
      return {
        title: `Reported coverage and protection, ${dis}, ${place}`,
        legend: [
          { label: "Reported coverage", color: "--st-cov-1", kind: "box" },
          { label: "Protected by vaccination (model)", color: "--imm-vaccine", kind: "box" },
          ...(measles ? [{ label: "Serosurvey review", color: "--cat-5", kind: "box" }] : []),
        ],
        read: "Each bar is a share of children, from 0 to 100%. Reported coverage counts doses given; protection counts children whose vaccination still stops infection today."
          + (measles ? ` The last bar is from the review of serosurveys: the share of children a first dose protects, across ${PAPER.take.of} countries (the line spans the 95% credible interval).` : ""),
        caption: `${pct(m.coverage[0])} reported, ${pct(T.vac)} protected by vaccination in the model.`,
        layer: "svg",
        draw(el) {
          const w = el.clientWidth, size = w < 420 ? 0 : w < 760 ? 1 : 2;
          drawBarChart(el, {
            orient: "h", categories: [narrowCats, midCats, cats][size], barShare: 0.5,
            series: [{ label: "Share of children", color: colors[0], colors, values: vals, ...(measles ? { lo: [null, null, 100 * PAPER.take.lo], hi: [null, null, 100 * PAPER.take.hi] } : {}) }],
            domain: [0, 100], ticks: [0, 25, 50, 75, 100], format: (v) => `${Math.round(v)}%`, valueLabels: (v) => `${Math.round(v)}%`,
            margin: { l: [128, 236, 330][size], r: 48, t: 8, b: 30 },
            tooltip: (i) => tipRows(cats[i], [{ label: "Share of children", color: colors[i], value: `${Math.round(vals[i])}%` }, ...(measles && i === 2 ? [{ label: "95% credible interval", color: colors[i], value: `${pct(PAPER.take.lo)} to ${pct(PAPER.take.hi)}` }] : [])]),
          });
        },
        table: {
          caption: `Reported coverage and protection against ${dis}, ${place}`,
          columns: [{ key: "a", label: "Measure" }, { key: "v", label: "Share of children (%)", format: (v) => String(Math.round(v)) }],
          rows: cats.map((a, i) => ({ a, v: vals[i] })),
        },
      };
    }
    // ---------------------------------------------------------------- reason 2: reported cases are a fraction of infections
    case "reporting": {
      const per = 40, R = PAPER.report;
      // a share written so a very small one is still readable ("0.0017%", not "0.0%")
      const sh = (v) => (v < 0.001 ? `${(100 * v).toPrecision(2)}%` : pct(v, 1));
      let rowsI, rangeNote, tabRows, title, readWhat, tabCaption;
      if (disease === "measles") {
        // measles: the serosurvey review's own estimate of the share of infections that reach the WHO case reports
        rowsI = [
          { label: `All countries, ${R.from} to ${R.to}`, share: R.med, text: pct(R.med, 1) },
          { label: "Low-income and lower-middle-income countries", share: R.low, text: pct(R.low, 1) },
        ];
        rangeNote = `95% credible intervals: ${pct(R.lo, 1)} to ${pct(R.hi, 1)} across countries; ${pct(R.lowLo, 1)} to ${pct(R.lowHi, 1)} in low-income and lower-middle-income countries.`;
        tabRows = [{ a: rowsI[0].label, m: pct(R.med, 1), r: `${pct(R.lo, 1)} to ${pct(R.hi, 1)}` }, { a: rowsI[1].label, m: pct(R.low, 1), r: `${pct(R.lowLo, 1)} to ${pct(R.lowHi, 1)}` }];
        title = "How many measles infections appear in the case reports";
        readWhat = `Each dot is one measles infection, ${per} in all for each group. The filled dots are the share of infections that appear in reports to WHO, as estimated in the serosurvey review (middle estimate).`;
        tabCaption = `Share of measles infections that appear in case reports to WHO, ${R.from} to ${R.to} (serosurvey review)`;
      } else {
        // diphtheria and pertussis: no review estimate exists, so the chart shows this setting's own implied share (the
        // reports against the model's infections, middle fitted run), beside measles in the same setting
        const imp = (d) => D.c.diseases[d]?.now?.implied_reporting;
        const me = imp(disease), ms = imp("measles");
        rowsI = me ? [{ label: `${cap(place)}, ${dis}`, share: me.med, text: sh(me.med) }] : [];
        if (ms) rowsI.push({ label: `${cap(place)}, measles, for comparison`, share: ms.med, text: sh(ms.med) });
        rangeNote = me ? `In the middle fitted run ${sh(me.med)} of ${dis} infections in ${place} reach the case reports (95% of fitted runs: ${sh(me.lo)} to ${sh(me.hi)}).`
          : `The model gives no reporting share for ${dis} in ${place} in the data files.`;
        tabRows = rowsI.map((r) => {
          const q = imp(r.label.includes("measles") ? "measles" : disease);
          return { a: r.label, m: sh(q.med), r: `${sh(q.lo)} to ${sh(q.hi)}` };
        });
        title = `How many ${dis} infections appear in the case reports, ${place}`;
        readWhat = `Each dot is one infection, ${per} in all for each row. The filled dots are the share of the model's infections that appear in reports to WHO (middle fitted run). ${cap(dis)} infections are mostly too mild to reach a clinic, so the share is far smaller than for measles.`;
        tabCaption = `Share of infections that appear in case reports to WHO, from the fitted model, ${place}`;
      }
      const over = rowsI.some((r) => r.share > 1);
      const empty = rowsI.some((r) => Math.round(r.share * per) === 0);
      const meaning = disease === "measles" ? ""
        : ` For measles the reporting fraction is close to how completely cases are notified; for ${dis} it also absorbs infections that are asymptomatic or too mild to reach care, so the values are far smaller and are not comparable with measles.`;
      return {
        title,
        legend: [{ label: "Reported infection", color: "--cat-1", kind: "dot" }, { label: "Infection never reported", color: "--st-dot-off", kind: "dot" }],
        read: readWhat,
        caption: rangeNote + meaning + (empty ? " A row with no filled dot has a share under 1 in 80." : "")
          + (over ? " A share above 100% means the model has fewer infections than there are reported cases, so every dot is filled." : ""),
        layer: "svg",
        draw(el) { drawDots(el, rowsI, per); },
        table: {
          caption: tabCaption,
          columns: [{ key: "a", label: disease === "measles" ? "Countries" : "Setting" }, { key: "m", label: "Middle estimate" }, { key: "r", label: "95% credible interval" }],
          rows: tabRows,
        },
      };
    }
    // ---------------------------------------------------------------- reason 3: R0 differs and is uncertain
    case "r0": {
      const [a, b] = R0_RANGE[disease];
      const spec = [];
      const withR0 = D.rows.filter((r) => D.set(r.iso)?.R0);
      for (const [crisis, head, nh] of [[true, "Settings in crisis", "In crisis"], [false, "Benchmark", "Benchmark"]]) {
        const rs = withR0.filter((r) => (r.iso !== "GBR") === crisis).sort((x, y) => D.set(y.iso).R0.med - D.set(x.iso).R0.med);
        if (!rs.length) continue;
        spec.push({ header: head, narrowHeader: nh });
        rs.forEach((r) => spec.push({ label: short(r), emphasis: r.iso === D.iso, range: D.set(r.iso).R0, r }));
      }
      const R = D.set()?.R0 ?? m.R0;
      const ticks = { measles: [6, 10, 15, 20, 25], diphtheria: [1, 2, 3, 4, 5, 6, 7], pertussis: [5, 10, 15, 20, 25, 30, 35] }[disease].filter((t) => t >= a && t <= b);
      return {
        title: `Basic reproduction number R0 for ${dis} after fitting, by setting`,
        legend: rangeLegend(dc),
        read: `Each row is one setting. The axis spans the range of R0 thought plausible for ${dis} before fitting (${r1(a)} to ${r1(b)}). The dot is the middle fitted run; the thick bar holds half of the fitted runs and the thin line 95%.`,
        caption: `R0 in ${place}: ${r1(R.med)} in the middle fitted run, ${r1(R.lo)} to ${r1(R.hi)} across 95% of them.`,
        layer: "svg",
        draw(el) {
          drawRowChart(el, {
            rows: spec, color: dc, domain: [a, b], ticks, format: (v) => `${v}`,
            axisLabel: narrowEl(el) ? "R0" : "R0: people one case would infect if nobody were immune",
            tooltip: (row) => tipRows(row.r.name, [
              { label: "R0, middle fitted run", color: dc, value: r1(row.range.med) },
              { label: "Half of fitted runs", color: dc, value: `${r1(row.range.q1)} to ${r1(row.range.q3)}` },
              { label: "95% of fitted runs", color: dc, value: `${r1(row.range.lo)} to ${r1(row.range.hi)}` },
            ]),
          });
        },
        table: {
          caption: `Basic reproduction number R0 for ${dis} after fitting, by setting (range thought plausible before fitting: ${r1(a)} to ${r1(b)})`,
          columns: [{ key: "n", label: "Setting" }, { key: "m", label: "Middle fitted run" }, { key: "h", label: "Half of fitted runs" }, { key: "r", label: "95% of fitted runs" }],
          rows: spec.filter((x) => x.r).map(({ r, range: q }) => ({ n: r.name, m: r1(q.med), h: `${r1(q.q1)} to ${r1(q.q3)}`, r: `${r1(q.lo)} to ${r1(q.hi)}` })),
        },
      };
    }
    // ---------------------------------------------------------------- what we did, by the numbers
    case "work": {
      const [ns, nc] = PAPER.bySurvey[disease];
      const cells = [
        { n: int(PAPER.surveys), unit: "serosurveys", sub: `${int(PAPER.records)} age-band records from ${PAPER.countries} countries; ${int(ns)} of the surveys measure ${dis}, in ${nc} countries` },
        { n: int(PAPER.bank[disease]), unit: "simulated histories per country", sub: `each a history of ${dis} immunity by single year of age from ${PAPER.bankFrom}, each from its own guess at the unknowns` },
        { n: int(n), unit: "fitted runs per setting and disease", sub: "drawn from the histories that match what the serosurveys measured, weighted by how well they match" },
        { n: "3 × " + D.c.years, unit: "futures × years", sub: `every fitted run is carried forward ${D.c.years} years with routine immunisation maintained, halved or stopped` },
      ];
      return {
        title: "From blood samples to fitted runs",
        legend: [],
        read: "Read top to bottom: each step uses the one before. The counts come from the serosurvey review and the data behind this site; the methods page has the detail.",
        caption: `${int(PAPER.surveys)} serosurveys, ${int(PAPER.bank[disease])} simulated histories per country, ${n} fitted runs for ${place}.`,
        layer: "html",
        draw(el) {
          el.innerHTML = `<ol class="st-work">${cells.map((c, i) => `<li style="--d:${i * 140}ms"><p class="st-work-n">${esc(c.n)}</p><p class="st-work-unit">${esc(c.unit)}</p><p class="st-work-sub">${esc(c.sub)}</p></li>`).join("")}</ol>`;
        },
        table: {
          caption: "The work behind the estimate, by the numbers",
          columns: [{ key: "n", label: "Count" }, { key: "u", label: "What" }, { key: "s", label: "Detail" }],
          rows: cells.map((c) => ({ n: c.n, u: c.unit, s: c.sub })),
        },
      };
    }
    // ---------------------------------------------------------------- immunity by age today
    case "immunity": {
      const P = m.now.profile, labels = ageLabels(m.ages);
      const series = [
        { key: "unvaccinated", label: "Unvaccinated, can be infected", color: "--imm-susceptible" },
        { key: "breakthrough", label: "Vaccinated, can still be infected", color: "--st-imm-breakthrough" },
        { key: "vaccine", label: "Protected by vaccination", color: "--imm-vaccine" },
        { key: "infection", label: "Immune after infection", color: "--imm-infection" },
      ].map((s) => ({ ...s, values: P.map((p) => 100 * p[s.key]) }));
      const eff = P.map((p) => 100 * p.eff_susc);
      return {
        title: `Immunity to ${dis} by age today, ${place}`,
        legend: series.map((s) => ({ label: s.label, color: s.color, kind: "box" })),
        read: "Each bar is one age group (100% is everyone of that age), and the number under it is the first year that group covers, so 5 covers ages 5 to 9. The two red segments at the foot of each bar are the people who can still be infected. This is the average of the fitted runs, not a survey of this population. Babies under one are shown before the protection they get from their mothers.",
        caption: `${pc1(m.now.susc.med)} of people can be infected in the middle fitted run (95% of fitted runs: ${pc1(m.now.susc.lo)} to ${pc1(m.now.susc.hi)}).`,
        layer: "svg",
        draw(el) {
          drawBarChart(el, {
            orient: "v", stacked: true, categories: labels, series, domain: [0, 100], ticks: [0, 25, 50, 75, 100],
            format: (v) => `${v}%`, axisLabel: "Age (years)",
            // the axis carries the first year of each band ("5" for ages 5 to 9), short enough for every band to be
            // labelled on a wide screen and for the last band to keep its label on a phone
            catFormat: (c) => c.split("–")[0],
            margin: { l: 60, r: 8, t: 16, b: 46 }, yTitle: narrowEl(el) ? "% of age group" : "Share of the age group",
            tooltip: (i) => tipRows(`${cap(ageWords(m.ages, i))} · ${sig(P[i].population, 2)} people`, [
              ...series.map((s) => ({ label: s.label, color: s.color, value: `${s.values[i].toFixed(1)}%` })),
              { label: "Can be infected, in all", color: "--chart-ink", value: `${eff[i].toFixed(1)}%` },
            ]),
          });
        },
        table: {
          caption: `Immunity to ${dis} by age today (% of each age group; average of the fitted runs), ${place}. Babies under one are shown before the protection they get from their mothers.`,
          columns: [{ key: "a", label: "Age group" }, ...series.map((s) => ({ key: s.key, label: s.label, format: (v) => v.toFixed(1) })), { key: "e", label: "Can be infected, in all", format: (v) => v.toFixed(1) }, { key: "n", label: "People", format: int }],
          rows: labels.map((a, i) => ({ a, ...Object.fromEntries(series.map((s) => [s.key, s.values[i]])), e: eff[i], n: P[i].population })),
        },
      };
    }
    // ---------------------------------------------------------------- R today across the settings
    case "reff": {
      const spec = grouped(D, (r) => r.reff.med, (r) => ({ range: r.reff }));
      // the axis fits the plotted values and their 95% lines, so settings whose R today is a hair either side of 1 can
      // still be told apart; R = 1 is always inside it
      const [d0, d1] = fitDomain(D.rows.flatMap((r) => [r.reff.lo, r.reff.hi]));
      const span = d1 - d0, zoomed = span < 0.3;
      const off = Math.max(...D.rows.flatMap((r) => [Math.abs(1 - r.reff.lo), Math.abs(1 - r.reff.hi)]));
      const ticks = (c) => niceTicks(d0, d1, c).filter((t) => t >= d0 && t <= d1);
      const tf = (v) => nice(v, span < 0.5 ? 2 : 1);
      return {
        title: `R today for ${dis}, by setting`,
        legend: [...rangeLegend(dc), { label: "R = 1", color: "--chart-threshold", kind: "dash" }],
        read: "Each row is one setting, grouped by whether a large outbreak within five years comes in at least half of model runs (likely) or fewer (unlikely) with routine immunisation maintained. The dot is the middle fitted run; the thick bar holds half of the fitted runs and the thin line 95%. Right of the dashed line an outbreak can grow. The axis is drawn to fit the settings shown, so it does not start at 0. The scale is logarithmic: the same distance means the same proportional change.",
        caption: `R today in ${place}: ${r2(m.now.reff.med)} in the middle fitted run (95% of fitted runs: ${r2(m.now.reff.lo)} to ${r2(m.now.reff.hi)}).`
          + (zoomed ? ` The axis is zoomed in: every setting's R today is within ${r2(off)} of 1.` : " The axis is fitted to the values shown, so it does not start at 0."),
        layer: "svg",
        draw(el) {
          drawRowChart(el, {
            rows: spec, color: dc, domain: [d0, d1], log: true,
            ticks: ticks(5), narrowTicks: ticks(4),
            format: tf, ref: { x: 1, label: "R = 1" }, axisLabel: narrowEl(el) ? "R today" : "R today: people one case infects now, given who is immune", labelWidth: [118, 150],
            tooltip: (row) => tipRows(row.r.name, [
              { label: "R today, middle fitted run", color: dc, value: r2(row.r.reff.med) },
              { label: "Half of fitted runs", color: dc, value: `${r2(row.r.reff.q1)} to ${r2(row.r.reff.q3)}` },
              { label: "95% of fitted runs", color: dc, value: `${r2(row.r.reff.lo)} to ${r2(row.r.reff.hi)}` },
              { label: "Fitted runs with R above 1", color: "--chart-threshold", value: pct(row.r.pReffAbove1) },
            ]),
          });
        },
        table: {
          caption: `R today for ${dis}, by setting: middle and ranges across each setting's fitted runs`,
          columns: [{ key: "n", label: "Setting" }, { key: "m", label: "R today (middle)" }, { key: "h", label: "Half of fitted runs" }, { key: "r", label: "95% of fitted runs" }, { key: "p", label: "Share with R above 1" }, { key: "s", label: "Can be infected (middle)" }],
          rows: spec.filter((x) => x.r).map(({ r }) => ({ n: r.name, m: r2(r.reff.med), h: `${r2(r.reff.q1)} to ${r2(r.reff.q3)}`, r: `${r2(r.reff.lo)} to ${r2(r.reff.hi)}`, p: pct(r.pReffAbove1), s: pc1(r.susc.med) })),
        },
      };
    }
    // ---------------------------------------------------------------- three futures: chance over time
    case "chance": {
      const keys = ["keep", "half", "stop"];
      const P = Object.fromEntries(keys.map((k) => [k, chance(S[k])]));
      // this chart's three lines often lie on top of each other, so each future carries its own dash pattern (and the
      // same pattern in the legend): a stack of three then still reads as three
      const DASH = { keep: null, half: "7 4", stop: "2 3" };
      const KIND = { keep: "line", half: "dash", stop: "dotline" };
      // how far apart the three curves are, in percentage points, averaged over the plotted months: a curve that
      // differs for a month or two while the runs first start to have outbreaks is still, over the five years, on top
      // of the others (the largest single-month gap would call that "apart")
      const gaps = P.keep.map((_, i) => 100 * (Math.max(P.keep[i], P.half[i], P.stop[i]) - Math.min(P.keep[i], P.half[i], P.stop[i])));
      const apart = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const last = Math.max(P.keep.at(-1), P.half.at(-1), P.stop.at(-1));
      const together = apart >= 5 ? "" : " The three futures lie on top of each other here: what happens to routine immunisation makes almost no difference"
        + (last >= 0.95 ? ", because an outbreak is already near-certain." : last <= 0.05 ? ", because an outbreak is unlikely under any of them." : " to how often an outbreak comes.");
      return {
        title: `Chance that a large ${dis} outbreak has happened, ${place}`,
        legend: keys.map((k) => ({ label: SC[k].label, color: SC[k].color, kind: KIND[k] })),
        read: `The share of the ${n} model runs that have had a large outbreak by each month. A line that climbs early means outbreaks come quickly; the gap between the lines is what routine immunisation changes. Each future has its own line: solid for maintained, dashed for halved, dotted for stopped.`,
        caption: `Within five years, a large outbreak comes in ${threeFutures(S.keep.p100.byYear.at(-1), S.half.p100.byYear.at(-1), S.stop.p100.byYear.at(-1), n)}.${together}`,
        layer: "line",
        draw(el) {
          const narrow = narrowEl(el);
          drawChart(el, {
            series: keys.map((k) => ({ name: k, label: SC[k].short, color: SC[k].color, dash: DASH[k], width: k === "stop" ? 2.5 : 2, points: P[k].map((p, mth) => ({ x: mth / 12, y: 100 * p })) })),
            x: xYears(5, el), y: { start: 0, end: 100, count: 5, format: (v) => `${Math.round(v)}%`, label: narrow ? "% of runs" : "Share of model runs" },
            directLabels: true, rightMargin: 96, leftMargin: narrow ? 54 : 64, tooltipRadius: 60,
            tooltip: ({ x }) => {
              const mth = Math.max(0, Math.min(P.stop.length - 1, Math.round(x * 12)));
              return tipHTML(mth % 12 === 0 && mth > 0 ? `By the end of year ${mth / 12}` : `By month ${mth}`, keys.map((k) => ({ label: SC[k].short, color: SC[k].color, value: `${ofRuns(P[k][mth], n)} runs` })));
            },
          });
        },
        table: {
          caption: `Share of ${n} model runs that have had a large ${dis} outbreak by each month, ${place}`,
          columns: [{ key: "mo", label: "Month" }, ...keys.map((k) => ({ key: k, label: SC[k].short, format: (v) => pct(v, 1) }))],
          rows: P.stop.map((_, mth) => mth).filter((mth) => mth % 3 === 0).map((mth) => ({ mo: mth, ...Object.fromEntries(keys.map((k) => [k, P[k][mth]])) })),
        },
      };
    }
    // ---------------------------------------------------------------- three futures: single runs, when it arrives
    case "runs": {
      const keys = ["keep", "stop"];
      const W = S.stop.inc.med.length;
      const line = (Q) => Q.med.map((y, w) => ({ x: weekX(w), y }));
      const area = (Q, a, b) => Q.med.map((_, w) => ({ x: weekX(w), lo: Q[a][w], hi: Q[b][w] }));
      const top = Math.max(...keys.flatMap((k) => [...S[k].inc.hi, ...m.sample[k].map((r) => Math.max(...r))]));
      return {
        title: `New ${dis} infections per week, ${place}`,
        legend: [
          legendLine("stop", "Stopped, middle run"), legendLine("keep", "Maintained, middle run"),
          { label: "Half and 95% of runs", color: SC.stop.color, kind: "band" },
          { label: "Single runs", color: SC.stop.color, kind: "thin" },
        ],
        read: `Thin lines are ${m.sample.stop.length} single runs of each future, each one possible epidemic. The thick line is the middle of all ${n} runs week by week; the darker band holds half of them and the paler band 95%. No single run follows the middle line.`,
        caption: S.stop.first.p100.share > 0 ? `If routine immunisation stops, the large outbreak arrives after ${yrs(S.stop.first.p100.med)} years in the middle of the runs that have one.` : "If routine immunisation stops, no run has a large outbreak within five years.",
        layer: "line",
        draw(el) {
          const series = [];
          for (const k of keys) m.sample[k].forEach((r, i) => series.push({ name: `run-${k}-${i}`, color: SC[k].color, width: 1, opacity: alpha("--st-run-alpha", 0.35), points: Array.from(r, (y, w) => ({ x: weekX(w), y })) }));
          series.push({ name: "keep", label: SC.keep.short, color: SC.keep.color, points: line(S.keep.inc), width: 2 });
          series.push({ name: "stop", label: SC.stop.short, color: SC.stop.color, points: line(S.stop.inc), width: 2.75 });
          drawChart(el, {
            series,
            bands: [
              { color: SC.keep.color, points: area(S.keep.inc, "lo", "hi"), opacity: 0.08 }, { color: SC.keep.color, points: area(S.keep.inc, "q1", "q3"), opacity: 0.12 },
              { color: SC.stop.color, points: area(S.stop.inc, "lo", "hi"), opacity: ribbon() * 0.6 }, { color: SC.stop.color, points: area(S.stop.inc, "q1", "q3"), opacity: ribbon() },
            ],
            x: xYears(5, el), y: { start: 0, end: (top || 1) * 1.04, count: 5, format: (v) => compact(v, 2), label: "Infections per week" },
            directLabels: true, rightMargin: 96, leftMargin: narrowEl(el) ? 54 : 64,
            tooltip: ({ x, y, metadata }) => {
              const w = Math.max(0, Math.min(W - 1, Math.round((x * 365 - 3.5) / 7)));
              const run = /^run-(keep|stop)/.exec(metadata?.series ?? "");
              return tipHTML(`Week ${w + 1}`, [
                ...(run ? [{ label: `This single run (${SC[run[1]].short.toLowerCase()})`, color: SC[run[1]].color, value: compact(y) }] : []),
                ...["stop", "keep"].map((k) => ({ label: `${SC[k].short}, middle run`, color: SC[k].color, value: `${compact(S[k].inc.med[w])} (${compact(S[k].inc.lo[w])} to ${compact(S[k].inc.hi[w])})` })),
              ]);
            },
          });
        },
        table: {
          caption: `New ${dis} infections per week, ${place}: middle run and 95% of ${n} runs, every fourth week`,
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
    // ---------------------------------------------------------------- the three diseases side by side
    case "diseases": {
      const d3 = D.meta.diseases.map((d) => ({ ...d, r: D.all.find((r) => r.disease === d.id) })).filter((d) => d.r);
      const rowsP = d3.map((d) => ({ label: d.label, emphasis: d.id === disease, pair: { from: 100 * k5(d.r), to: 100 * s5(d.r) }, d }));
      const rowsR = d3.map((d) => ({ label: d.label, emphasis: d.id === disease, color: DISEASE_COLOR[d.id], range: d.r.reff, d }));
      const lo = Math.min(...d3.map((d) => d.r.reff.lo)), hi = Math.max(...d3.map((d) => d.r.reff.hi));
      // the axis holds every 95% line whole: the first of these bounds that is outside all of them
      const d0 = [0.5, 0.25, 0.125, 0.0625].find((v) => v <= lo * 0.9) ?? lo / 2, d1 = [2.2, 4.5, 8.5, 17].find((v) => v >= hi * 1.05) ?? hi * 1.1;
      // a disease whose 95% of fitted runs covers less than a fiftieth of the axis has a bar too short to see at this
      // width, so the caption gives the two numbers instead of leaving a lone dot unexplained
      const span = Math.log(d1) - Math.log(d0);
      const thin = d3.filter((d) => (Math.log(d.r.reff.hi) - Math.log(d.r.reff.lo)) / span < 0.02);
      return {
        title: `Three diseases side by side, ${place}`,
        legend: [{ label: SC.keep.label, color: SC.keep.color, kind: "ring" }, { label: SC.stop.label, color: SC.stop.color, kind: "dot" },
          ...d3.map((d) => ({ label: `${d.label}, R today`, color: DISEASE_COLOR[d.id], kind: "box" }))],
        read: `Top: the share of ${n} model runs with a large outbreak within five years; the ring is with routine immunisation maintained, the dot with it stopped. Bottom: R today for each disease, one colour each (dot the middle fitted run, bars half and 95% of fitted runs; logarithmic scale).`,
        caption: d3.map((d) => `${d.label} ${pct(k5(d.r))} maintained, ${pct(s5(d.r))} stopped`).join("; ") + "."
          + thin.map((d) => ` The ${d.label.toLowerCase()} bars are too short to see: 95% of its fitted runs put R today between ${r2(d.r.reff.lo)} and ${r2(d.r.reff.hi)}.`).join(""),
        layer: "duo", split: [1, 1],
        panels: ["Large outbreak within five years, share of model runs", "R today"],
        draw({ top, bottom }) {
          drawRowChart(top, {
            rows: rowsP, fromColor: SC.keep.color, toColor: SC.stop.color, domain: [0, 100], ticks: [0, 25, 50, 75, 100], format: (v) => `${v}%`, labelWidth: [92, 120], axisLabel: narrowEl(top) ? "% of runs" : "Share of model runs",
            tooltip: (row) => tipRows(`${row.d.label}, ${place}`, [
              { label: "Maintained, within five years", color: SC.keep.color, value: pct(k5(row.d.r)) },
              { label: "Stopped, within five years", color: SC.stop.color, value: pct(s5(row.d.r)) },
            ]),
          });
          drawRowChart(bottom, {
            rows: rowsR, color: dc, domain: [d0, d1], log: true, ticks: [0.0625, 0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 16].filter((t) => t >= d0 && t <= d1),
            narrowTicks: (() => { const all = [0.125, 0.25, 0.5, 1, 2, 4, 8, 16].filter((t) => t >= d0 && t <= d1); return all.length > 5 ? all.filter((t) => Number.isInteger(Math.log2(t) / 2)) : all; })(),
            axisLabel: "R today (log scale)",
            format: (v) => `${v}`, ref: { x: 1, label: "R = 1" }, labelWidth: [92, 120],
            tooltip: (row) => tipRows(`${row.d.label}, ${place}`, [
              { label: "R today, middle fitted run", color: DISEASE_COLOR[row.d.id], value: r2(row.d.r.reff.med) },
              { label: "95% of fitted runs", color: DISEASE_COLOR[row.d.id], value: `${r2(row.d.r.reff.lo)} to ${r2(row.d.r.reff.hi)}` },
            ]),
          });
        },
        table: {
          caption: `Three diseases in ${place}: chance of a large outbreak within five years, and R today`,
          columns: [{ key: "d", label: "Disease" }, { key: "k", label: "Maintained" }, { key: "s", label: "Stopped" }, { key: "r", label: "R today, middle (95% of fitted runs)" }],
          rows: d3.map((d) => ({ d: d.label, k: pct(k5(d.r)), s: pct(s5(d.r)), r: `${r2(d.r.reff.med)} (${r2(d.r.reff.lo)} to ${r2(d.r.reff.hi)})` })),
        },
      };
    }
    // ---------------------------------------------------------------- how sure: spread across the fitted runs
    case "spread": {
      const G = D.byImm, years = D.c.years;
      const spec = [{ header: "Starting point", narrowHeader: "Starting point" },
        ...G.map((g) => ({ label: g.label, narrowLabel: g.narrowLabel, g, tick: g.stop.length ? median(g.stop) / 365 : null, dots: [{ values: g.stop.map((d) => d / 365), color: SC.stop.color }, { values: g.keep.map((d) => d / 365), color: SC.keep.color, ring: true }] }))];
      const when = (a) => (a.length ? `${yrs(median(a))} years (${yrs(quantile(a, 0.025))} to ${yrs(quantile(a, 0.975))})` : "no run");
      // the axis stops where the runs do: when every outbreak arrives in the first months, five years of empty axis
      // would squeeze them all into a sliver
      const latest = Math.max(0, ...G.flatMap((g) => [...g.stop, ...g.keep])) / 365 || years; // no run has one: full axis
      const tick = latest <= 0.55 ? 1 / 12 : latest <= 1.1 ? 0.25 : latest <= 2.6 ? 0.5 : 1;
      const end = Math.min(years, Math.max(tick, Math.ceil(latest / tick - 1e-9) * tick));
      const axisTicks = Array.from({ length: Math.round(end / tick) + 1 }, (_, i) => i * tick);
      const mth = (v) => Math.round(v * 12);
      const tickText = (v, narrow) => (v === 0 ? "0" : mth(v) % 12 === 0 ? (narrow ? `${mth(v) / 12}y` : `${mth(v) / 12} yr`) : narrow ? `${mth(v)}m` : `${mth(v)} mo`);
      const endWords = mth(end) % 12 === 0 ? `${mth(end) / 12} ${mth(end) === 12 ? "year" : "years"}` : `${mth(end)} ${mth(end) === 1 ? "month" : "months"}`;
      // a row piled too thick to draw as dots is drawn as a density strip (bars.js), and the caption says so
      const dense = G.some((g) => isDense([...g.stop, ...g.keep].map((d) => d / 365), 0, end));
      // a row whose middle run sits in a gap: almost no runs within a twentieth of the axis either side of it, so the
      // middle bar does not mark where the runs are
      const bimodal = G.filter((g) => {
        if (g.stop.length < 20) return false;
        const mid = median(g.stop) / 365;
        return g.stop.filter((d) => Math.abs(d / 365 - mid) <= 0.05 * end).length < 0.03 * g.stop.length;
      });
      return {
        title: `When the large ${dis} outbreak arrives, run by run, ${place}`,
        legend: [
          { label: "Stopped: one run", color: SC.stop.color, kind: "dot" },
          { label: "Stopped: middle of the row", color: "--chart-ink", kind: "tick" },
          { label: "Maintained: one run", color: SC.keep.color, kind: "ring" },
        ],
        read: `Each dot is one of the ${n} runs, placed at the time its large outbreak happens; runs without one within five years are not drawn. The rows split the runs in three by R today in the fitted run they start from, most immune at the top.`,
        caption: "If routine immunisation stops: " + G.map((g) => `${g.narrowLabel.toLowerCase()} ${g.stop.length} of ${g.n}`).join(", ") + " runs have a large outbreak."
          + (end < years ? ` The axis stops at ${endWords} because no run takes longer.` : "")
          + (dense ? " Where runs pile up, the band shows how many." : "")
          + bimodal.map((g) => ` The middle run of the ${g.label.toLowerCase()} row falls between two groups of runs.`).join(""),
        layer: "svg",
        draw(el) {
          const narrow = narrowEl(el);
          drawRowChart(el, {
            rows: spec, domain: [0, end], ticks: axisTicks, labelWidth: [96, 150],
            format: (v) => tickText(v, narrow), axisLabel: narrow ? "Time until the large outbreak" : "Time from the start until the large outbreak",
            tooltip: (row) => tipRows(`${row.g.label} · ${row.g.n} runs`, [
              { label: "Stopped: arrives after", color: SC.stop.color, value: when(row.g.stop), sub: `${row.g.stop.length} of ${row.g.n} runs have one` },
              { label: "Maintained: runs with a large outbreak", color: SC.keep.color, value: `${row.g.keep.length} of ${row.g.n}`, sub: `R today in these runs: ${r2(row.g.reff[0])} to ${r2(row.g.reff[1])}` },
            ]),
          });
        },
        table: {
          caption: `Model runs grouped by how immune their fitted run is, ${place}: when the large ${dis} outbreak arrives (middle and 95% of the runs in the group that have one)`,
          columns: [{ key: "l", label: "Starting point" }, { key: "o", label: "R today in these runs" }, { key: "n", label: "Runs" }, { key: "s", label: "Stopped: arrives after" }, { key: "k", label: "Maintained: runs with a large outbreak" }],
          rows: G.map((g) => ({ l: g.label, o: `${r2(g.reff[0])} to ${r2(g.reff[1])}`, n: g.n, s: `${when(g.stop)}; ${g.stop.length} of ${g.n} runs`, k: `${g.keep.length} of ${g.n}` })),
        },
      };
    }
    // ---------------------------------------------------------------- how sure: R0 sensitivity
    case "sweep": {
      const sw = D.sw;
      if (!sw) return null;
      const [a, b] = R0_RANGE[disease];
      const keys = ["keep", "stop"];
      // where a large outbreak is near-certain at almost every plausible R0, the chance is a flat line at 100% and
      // says nothing; the sweep then plots the middle month the outbreak arrives, which does change with R0
      const flat = sweepFlat(sw);
      const pts = (k) => (flat
        ? sw.r0.map((x, i) => ({ x, y: sw[k].month[i] })).filter((p) => p.y != null)
        : sw.r0.map((x, i) => ({ x, y: 100 * sw[k].chance[i] })));
      const monthTop = !flat ? 0 : Math.max(...keys.flatMap((k) => sw[k].month.filter((v) => v != null)));
      const mon = (v) => (v == null ? "no outbreak" : `month ${Math.round(v)}`);
      // in the month view each point is the middle of the runs that have an outbreak; one built on under a tenth of the
      // runs is drawn as a ring, as the few runs behind it can say little (a chance is always built on every run)
      const few = (k, i) => flat && sw[k].month[i] != null && sw[k].chance[i] < 0.1;
      const hollowAny = keys.some((k) => sw.r0.some((_, i) => few(k, i)));
      const ptsH = (k) => (flat
        ? sw.r0.map((x, i) => ({ x, y: sw[k].month[i], i })).filter((p) => p.y != null)
        : sw.r0.map((x, i) => ({ x, y: 100 * sw[k].chance[i], i }))).map((p) => ({ ...p, hollow: few(k, p.i) }));
      const dropped = !flat ? 0 : keys.reduce((s, k) => s + sw[k].month.filter((v) => v == null).length, 0);
      return {
        title: flat ? `How soon a large ${dis} outbreak arrives, by R0, ${place}` : `Chance of a large ${dis} outbreak within five years, by R0, ${place}`,
        legend: [legendLine("keep"), legendLine("stop"), { label: "This setting's estimate", color: "--chart-ink", kind: "dash" }],
        read: `Each point is ${D.sweep.runs} model runs with R0 held at that value and everything else as fitted. The axis spans the range of R0 thought plausible before fitting; the dashed line is this setting's estimate. `
          + (flat
            ? `Each point is the middle month the outbreak arrives, among the runs that have one.${dropped ? " Where no run has an outbreak at all there is no point to draw, so the line starts further along." : ""} The data table with this step gives the chance as well as the month.`
            : "The tooltip gives the middle month the outbreak arrives, among runs that have one."),
        caption: flat
          ? `A large outbreak comes in at least 95% of runs ${sweepSaturated(sw)}, so what changes is how soon it arrives.${hollowAny ? " Hollow points come from only a small share of runs." : ""}`
          : `At the estimate (R0 ${r1(sw.estimate)}): ${pct(sw.keep.chance[sw.at_estimate])} maintained, ${pct(sw.stop.chance[sw.at_estimate])} stopped.`,
        layer: "line",
        draw(el) {
          const narrow = narrowEl(el);
          drawChart(el, {
            series: keys.map((k) => ({ name: k, label: SC[k].short, color: SC[k].color, width: k === "stop" ? 2.5 : 2, points: pts(k) })),
            scatter: keys.map((k) => ({ name: `${k}-pts`, color: SC[k].color, radius: 3.5, opacity: 1, points: ptsH(k) })),
            vlines: [{ x: sw.estimate, label: narrow ? `R0 ${r1(sw.estimate)}` : `Estimate R0 ${r1(sw.estimate)}`, dash: "5 4", chip: true }],
            // a little room either side of the plotted range, so the points at the lowest and highest R0 are drawn
            // whole rather than cut in half by the edge of the plot
            x: { start: a - 0.03 * (b - a), end: b + 0.03 * (b - a), count: 6, format: (v) => (Number.isInteger(v) ? String(v) : nice(v, 1)), label: narrow ? "R0" : "R0, the basic reproduction number" },
            y: flat
              // the domain runs a little past the highest point drawn, so that point is not clipped by the top of the
              // plot area and the estimate's label has a clear strip to sit in
              ? { start: 0, end: Math.ceil(monthTop * 1.18), count: 6, format: (v) => `${Math.round(v)}`, label: narrow ? "Months" : "Months until the outbreak" }
              : { start: 0, end: 112, count: 5, format: (v) => `${Math.round(v)}%`, label: narrow ? "% of runs" : "Share of model runs" },
            directLabels: true, rightMargin: 96, leftMargin: narrow ? 52 : 64, tooltipRadius: 80,
            tooltip: ({ x }) => {
              const i = sw.r0.reduce((best, v, j) => (Math.abs(v - x) < Math.abs(sw.r0[best] - x) ? j : best), 0);
              return tipHTML(`R0 ${r1(sw.r0[i])}${i === sw.at_estimate ? " (estimate)" : ""}`, keys.map((k) => ({ label: SC[k].short, color: SC[k].color, value: `${pct(sw[k].chance[i])}, ${mon(sw[k].month[i])}` })));
            },
          });
        },
        table: {
          caption: `Chance of a large ${dis} outbreak within five years, and the middle month it arrives among runs that have one, with R0 held at each value, ${place}`,
          columns: [{ key: "r", label: "R0" }, ...keys.flatMap((k) => [{ key: `${k}c`, label: `${SC[k].short}: chance` }, { key: `${k}m`, label: `${SC[k].short}: middle month` }])],
          rows: sw.r0.map((r, i) => ({ r: `${r1(r)}${i === sw.at_estimate ? " (estimate)" : ""}`, ...Object.fromEntries(keys.flatMap((k) => [[`${k}c`, pct(sw[k].chance[i])], [`${k}m`, sw[k].month[i] == null ? "–" : String(Math.round(sw[k].month[i]))]])) })),
        },
      };
    }
    default: return null;
  }
}

// rows of dots, one dot per infection, the reported share filled (the "reporting" step)
function drawDots(el, rows, per) {
  forgetChart(el); // the layers are shared between steps: see svgRoot() in bars.js
  el.innerHTML = "";
  const W = Math.max(el.clientWidth, 260), H = Math.max(el.clientHeight, 160);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true", class: "st-svg st-dots" })) svg.setAttribute(k, v);
  // the two blocks share the whole panel between them, and the number of columns is chosen so the grid of dots fills
  // the space each block has in both directions, instead of sitting in a thin strip with blank space above and below
  const blockH = H / rows.length;
  const headH = 26, footH = 10;
  const free = Math.max(40, blockH - headH - footH); // height a block's dots can use
  const colChoices = [per, 20, 10, 8, 5].filter((c) => c <= per);
  const cellOf = (c) => Math.min((W - 8) / c, free / Math.ceil(per / c));
  const cols = colChoices.reduce((best, c) => (cellOf(c) > cellOf(best) ? c : best), colChoices[0]);
  const lines = Math.ceil(per / cols), cell = cellOf(cols);
  const r = Math.max(3.5, Math.min(cell * 0.42, 18));
  const x0 = Math.max(4, (W - cols * cell) / 2); // the grid sits in the middle of the panel's width
  rows.forEach((row, j) => {
    const y0 = j * blockH;
    // the dots sit in the middle of whatever height is left under the heading
    const dotTop = y0 + headH + Math.max(0, (blockH - headH - footH - lines * cell) / 2);
    const t = document.createElementNS(NS, "text");
    t.setAttribute("x", 4); t.setAttribute("y", y0 + 14); t.setAttribute("class", "st-annot-strong");
    t.textContent = `${row.label}: ${row.text}`;
    svg.append(t);
    const filled = Math.min(per, Math.round(row.share * per));
    for (let i = 0; i < per; i++) {
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", (x0 + cell / 2 + (i % cols) * cell).toFixed(1));
      c.setAttribute("cy", (dotTop + cell / 2 + Math.floor(i / cols) * cell).toFixed(1));
      c.setAttribute("r", r.toFixed(1));
      c.setAttribute("fill", css(i < filled ? "--cat-1" : "--st-dot-off"));
      c.setAttribute("class", "st-pop");
      c.style.setProperty("--d", `${i * 14 + j * 300}ms`);
      svg.append(c);
    }
  });
  el.append(svg);
}
