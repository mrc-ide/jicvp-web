// Country briefs: a printable, situation-report style brief per setting, built from the precomputed runs
// (data/precomputed/<ISO>.json), the cross-setting overview, the summary of the fitted worlds (data/worlds.json) and the WHO / WUENIC context.
// A brief answers, for one country: how exposed is it now, how soon could outbreaks follow if routine immunisation is
// disrupted, who would be affected, and how sure are we. Measles (the benchmarked disease) is shown in full;
// diphtheria and pertussis are experimental and shown briefly. Sentences and derived numbers: src/briefs/derive.js.
import {
  $, $$, SCENARIO, compact, countryOptions, downloadCSV, esc, getJSON, initPage, loadContext, loadCountry, loadMeta, loadWorlds,
  loadOverview, nice, onRedraw, pct, readParams, roundTo, signed, writeParams,
} from "../common.js";
import { drawChart, renderTable, setLegend, tipHTML } from "../charts.js";
import { YEAR, crossingDay, monthsIn, immunityR0Link } from "../summary.js";
import { ageLabels, ageWords, fiveYearGroups, under5Groups, weightedShare } from "../ages.js";
import { axisNum, barChart, hideTip, niceDomain, rowsChart } from "../briefs/svg.js";
import {
  MARK_YEARS, among, deriveMeasles, experimental, freqRuns, inText, kindLabel, lc, measlesMessages, n100, num, ordinal, pctPeople,
  sensitivity, share, shortName, situation, span, when,
} from "../briefs/derive.js";
import { CSV_HEADER, briefRows } from "../briefs/csv.js";

initPage("briefs");

const DEFAULT = "PSE";
const SC = ["keep", "half", "stop"];
const SC_LABEL = { keep: "Maintained", half: "Halved", stop: "Stopped" };
const state = { iso: null, meta: null, overview: null, recon: null, data: null, ctx: null, B: null, log: false, seq: 0 };
const fmtDate = (s) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "–");
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const yearsTick = (v) => (Math.abs(v - Math.round(v)) > 1e-6 ? "" : v === 0 ? "0" : `${Math.round(v)} y`);
const rng = (q, f = compact) => (q ? `${f(q.lo)} to ${f(q.hi)}` : "–");
const dash = (q, f) => `${f(q.lo)}–${f(q.hi)}`;
const r2 = (v) => nice(v, 2);
/** a logarithmic axis from 1 with a gridline and a label at each power of ten only */
const decades = (end) => ({ count: Math.max(2, Math.floor(Math.log10(end))), format: (v) => { const l = Math.log10(v); return Math.abs(l - Math.round(l)) < 1e-6 ? axisNum(v) : ""; } });
/** a small share (of infections reported), to two significant figures */
const pctSmall = (v) => (v == null ? "–" : v > 0 && v < 0.001 ? "less than 0.1%" : `${+(100 * v).toPrecision(2)}%`);

// ------------------------------------------------------------------ chart registry: redraw on theme change, resize, print
const charts = new Map(); // element -> draw()
const widths = new WeakMap();
const timers = new WeakMap();
const ro = new ResizeObserver((entries) => {
  for (const e of entries) {
    const el = e.target, w = Math.round(e.contentRect.width);
    if (widths.get(el) === w) continue;
    widths.set(el, w);
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => { const d = charts.get(el); if (d && el.isConnected) safeDraw(el, d); }, 120));
  }
});
function safeDraw(el, draw) {
  try {
    draw();
  } catch (e) {
    console.error(e);
    el.innerHTML = `<p class="chart-error">This chart could not be drawn. The numbers are in the table below.</p>`;
  }
}
/** own: the chart is one of ours (src/briefs/svg.js); charts.js already watches the size of its own charts */
function register(el, draw, own = false) {
  charts.set(el, draw);
  if (own && !widths.has(el)) { widths.set(el, Math.round(el.clientWidth)); ro.observe(el); }
  safeDraw(el, draw);
}
function forget(el) { charts.delete(el); ro.unobserve(el); }
function redrawAll() {
  hideTip();
  for (const [el, draw] of charts) { if (el.isConnected) safeDraw(el, draw); else forget(el); }
}
let pending = 0;
function scheduleRedraw() {
  if (pending) return;
  pending = requestAnimationFrame(() => { pending = 0; if (state.B) redrawAll(); });
}
onRedraw(scheduleRedraw);
new MutationObserver(scheduleRedraw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

// ------------------------------------------------------------------ print: light colours, A4 width, charts redrawn to fit
let printing = false, savedTheme = null;
function enterPrint() {
  if (printing) return;
  printing = true;
  const root = document.documentElement;
  savedTheme = root.getAttribute("data-theme");
  root.setAttribute("data-theme", "light");
  root.classList.add("brief-print");
  if (state.B) redrawAll();
}
function exitPrint() {
  if (!printing) return;
  printing = false;
  const root = document.documentElement;
  if (savedTheme) root.setAttribute("data-theme", savedTheme); else root.removeAttribute("data-theme");
  root.classList.remove("brief-print");
  if (state.B) redrawAll();
}
addEventListener("beforeprint", enterPrint);
addEventListener("afterprint", exitPrint);
matchMedia("print").addEventListener?.("change", (e) => (e.matches ? enterPrint() : exitPrint()));
window.__briefPrint = { enter: enterPrint, exit: exitPrint }; // for tests (emulated print media)

// ------------------------------------------------------------------ legends that do not change with the country
const keyHTML = (cls, style, label) => `<li><i class="key ${cls}" style="${style}" aria-hidden="true"></i>${esc(label)}</li>`;
const PROFILE = [
  { key: "unvaccinated", label: "Not vaccinated, never infected", color: "--imm-susceptible" },
  { key: "breakthrough", label: "Vaccinated but not protected", color: "--imm-susceptible", opacity: 0.45 },
  { key: "vaccine", label: "Protected by vaccination", color: "--imm-vaccine" },
  { key: "infection", label: "Immune after infection", color: "--imm-infection" },
];
function buildStatic() {
  setLegend($("#fig-out-legend"), [
    { label: SC_LABEL.keep, color: SCENARIO.keep.color },
    { label: SC_LABEL.half, color: SCENARIO.half.color, kind: "dash" },
    { label: SC_LABEL.stop, color: SCENARIO.stop.color },
  ]);
  setLegend($("#fig-reff-legend"), [
    { label: SC_LABEL.keep, color: SCENARIO.keep.color },
    { label: SC_LABEL.stop, color: SCENARIO.stop.color },
    { label: "95% of runs", color: SCENARIO.stop.color, kind: "band" },
    { label: "R = 1", color: "--chart-threshold", kind: "dash" },
  ]);
  setLegend($("#fig-inc-legend"), [
    { label: `${SC_LABEL.keep} (middle)`, color: SCENARIO.keep.color },
    { label: `${SC_LABEL.stop} (middle)`, color: SCENARIO.stop.color },
    { label: "Half of runs / 95% of runs", color: SCENARIO.stop.color, kind: "band" },
  ]);
  $("#fig-inc-legend").insertAdjacentHTML("beforeend", keyHTML("key-thin", "background:var(--sc-disruption)", "Single runs"));
  $("#fig-profile-legend").innerHTML = PROFILE.map((p) => keyHTML("key-box", `background:var(${p.color})${p.opacity ? `;opacity:${p.opacity}` : ""}`, p.label)).join("");
  setLegend($("#fig-age-legend"), [
    { label: SC_LABEL.keep, color: SCENARIO.keep.color, kind: "box" },
    { label: SC_LABEL.stop, color: SCENARIO.stop.color, kind: "box" },
  ]);
  $("#fig-age-legend").insertAdjacentHTML("beforeend", keyHTML("key-ci", "", "95% of runs"));
  setLegend($("#fig-coverage-legend"), [
    { label: "MCV1", color: "--cat-1" },
    { label: "MCV2", color: "--cat-1", kind: "dash" },
    { label: "DTP1", color: "--chart-ink" },
    { label: "DTP3", color: "--chart-ink", kind: "dash" },
  ]);
  setLegend($("#fig-history-legend"), [
    { label: "Modelled infections (middle)", color: "--cat-1" },
    { label: "95% of runs", color: "--cat-1", kind: "band" },
    { label: "Reported cases", color: "--chart-ink", kind: "dot" },
  ]);
}

// ------------------------------------------------------------------ header
function renderHeader() {
  const { data, meta, overview, B } = state;
  const d = B.M.d;
  $("#brief-country").textContent = data.name;
  document.title = `${data.name} · Country brief · JICVP`;
  const fill = (k, v) => $$(`[data-brief="${k}"]`).forEach((e) => (e.textContent = v));
  const ns = data.introduced.map((i) => i.n);
  const yearly = ns.length === data.years && ns.every((n) => n === ns[0]);
  const intro = yearly ? `${ns[0]} infections introduced a year` : `${ns.reduce((a, b) => a + b, 0)} infections introduced`;
  fill("country", data.name);
  fill("country-in", inText(data.name));
  // the measles tag names the one benchmark; on the benchmark's own brief it says that this setting is it
  const tag = $("#brief-bench-tag");
  if (tag) {
    const own = data.iso === "GBR";
    tag.textContent = own ? "The benchmark setting" : "Checked against UK data only";
    tag.title = own
      ? "The United Kingdom is the site's benchmark: its measles R today is compared with the UK Health Security Agency's 2023 risk assessment for England. Nothing is fitted to it."
      : "The measles fit has been compared with one independent estimate: the UK Health Security Agency's 2023 risk assessment for England. Nothing is fitted to it.";
  }
  fill("runs", data.runs);
  fill("n", meta.countries.length);
  fill("years", WORDS[data.years] ?? data.years);
  fill("intro", intro);
  fill("r0", `${r2(d.R0.lo)} to ${r2(d.R0.hi)}`);
  const dose = (i) => (d.vaccine === "MCV1" ? `MCV${i + 1}` : `dose ${i + 1}`);
  const facts = [
    ["Population (model)", compact(d.population)],
    [`Measles vaccination, ${d.coverage_year}`, d.coverage.map((c, i) => `${dose(i)} ${roundTo(100 * c)}%`).join(" · ")],
    ["Model runs", `${data.runs} per scenario`],
    ["Horizon", `${data.years} years · ${intro.replace("infections introduced", "introductions")}`],
    ["Model data", fmtDate(meta.worlds?.generated ?? overview.generated)],
  ];
  $("#brief-facts").innerHTML = facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("");
}

// ------------------------------------------------------------------ 1. measles: situation, key figures, messages
function renderSituation() {
  const { data, B } = state;
  const M = B.M, d = M.d, r = d.now.reff, s = d.now.susc, pA = M.pA;
  $("#brief-situation").innerHTML = `<span class="brief-pill brief-pill-${M.kind}">${esc(kindLabel(M))}</span> ${situation(M, data.name)}`;
  const tiles = [
    {
      label: "Reproduction number (R) today", value: dash(r, r2), ci: `middle run ${r2(r.med)}`,
      sub: pA <= 0 ? "below 1 in every run: introductions fade out for now" : pA >= 1 ? "above 1 in every run: an outbreak can already grow" : `above 1 in ${share(pA)} of runs, where an outbreak can already grow`,
    },
    {
      label: "People who can still be infected", value: `${pctPeople(s.lo).replace("%", "")}–${pctPeople(s.hi)}`, ci: `middle run ${pctPeople(s.med)}`,
      sub: "not vaccinated, or vaccinated but not protected, and never infected",
    },
  ];
  $("#brief-tiles").innerHTML = tiles.map((t) => `<div class="tile"><dt>${esc(t.label)}</dt><dd class="tile-value">${esc(t.value)}</dd><dd class="tile-ci">${esc(t.ci)}</dd><dd class="tile-sub">${esc(t.sub)}</dd></div>`).join("");

  // chance of a large outbreak within 1, 2 and 5 years, by scenario: a small table with a bar in each cell
  const ys = MARK_YEARS(M.horizon);
  const key = (k) => (SCENARIO[k].dash ? `<i class="key key-dash" style="border-top-color:var(${SCENARIO[k].color})" aria-hidden="true"></i>` : `<i class="key" style="background:var(${SCENARIO[k].color})" aria-hidden="true"></i>`);
  $("#brief-chance").innerHTML = `
    <p class="tile-label" id="brief-chance-title">Chance of a large measles outbreak</p>
    <table class="chance" aria-labelledby="brief-chance-title brief-chance-def">
      <thead><tr><th scope="col">Routine immunisation</th>${ys.map((y, i) => `<th scope="col" class="num">${i === 0 ? "within " : ""}${y} year${y === 1 ? "" : "s"}</th>`).join("")}</tr></thead>
      <tbody>${SC.map((k) => `<tr><th scope="row">${key(k)}${SC_LABEL[k]}</th>${ys.map((y) => {
    const p = d.scenarios[k].p100.byYear[y - 1];
    return `<td class="num"><span class="chance-v">${share(p)}</span><span class="chance-bar" aria-hidden="true"><i style="width:${(100 * p).toFixed(1)}%;background:var(${SCENARIO[k].color})"></i></span></td>`;
  }).join("")}</tr>`).join("")}</tbody>
    </table>
    <p class="tile-sub" id="brief-chance-def">Share of ${data.runs} model runs that have had more than 1 in 100 people (${compact(0.01 * d.population, 2)} here) infected within 12 months.</p>`;
}

function renderMessages() {
  $("#brief-messages").innerHTML = measlesMessages(state.B.M).map((m) => `<li>${m}</li>`).join("");
}

// ------------------------------------------------------------------ 2. how soon: chance of an outbreak, R, weekly infections
function drawOut() {
  const { data, B } = state;
  const S = B.M.S, H = data.years;
  const el = $("#fig-out-chart");
  const order = ["keep", "stop", "half"]; // the dashed line last, so that it shows where lines coincide
  const spec = {
    series: order.map((k) => ({ name: k, label: SC_LABEL[k], color: SCENARIO[k].color, dash: SCENARIO[k].dash, width: k === "keep" ? 2 : 2.5, points: S[k].p100.monthly.map((p, m) => ({ x: m / 12, y: 100 * p })) })),
    x: { start: 0, end: H, count: H, format: yearsTick },
    y: { start: 0, end: 100, count: 5, format: (v) => `${Math.round(v)}%` },
    leftMargin: 46,
    tooltip: (p) => {
      const m = Math.min(S.keep.p100.monthly.length - 1, Math.max(0, Math.round(p.x * 12)));
      return tipHTML(`By month ${m}`, SC.map((k) => ({ label: SC_LABEL[k], color: SCENARIO[k].color, value: `${share(S[k].p100.monthly[m])} of runs` })));
    },
  };
  register(el, () => drawChart(el, spec));
  const half = (k) => { const m = S[k].p100.monthly.findIndex((q) => q >= 0.5); return m < 0 ? null : m; };
  const h = { keep: half("keep"), half: half("half"), stop: half("stop") };
  const IF = { stop: "if routine immunisation stops", half: "if it is halved", keep: "if it is maintained" };
  let caption;
  if (h.stop != null && h.stop === h.half && h.stop === h.keep) {
    caption = `Half of runs have had a large outbreak by month ${h.stop} whatever is done to routine immunisation: the three lines lie almost on top of one another.`;
  } else {
    const yes = ["stop", "half", "keep"].filter((k) => h[k] != null).map((k) => `by month ${h[k]} ${IF[k]}`);
    const no = ["stop", "half", "keep"].filter((k) => h[k] == null).map((k) => IF[k]);
    caption = (yes.length ? `Half of runs have had a large outbreak ${yes.length > 1 ? `${yes.slice(0, -1).join(", ")} and ${yes.at(-1)}` : yes[0]}` : "")
      + (no.length ? `${yes.length ? "; fewer" : "Fewer"} than half do within ${WORDS[H] ?? H} years ${no.join(" or ")}` : "") + ".";
  }
  $("#fig-out-caption").textContent = caption;
  renderTable($("#fig-out-table"), {
    caption: "Share of model runs that have had a large outbreak (more than 1 in 100 people infected within 12 months) by each month, every third month",
    columns: [{ key: "m", label: "Month" }, ...SC.map((k) => ({ key: k, label: SC_LABEL[k], format: share }))],
    rows: S.keep.p100.monthly.map((_, m) => ({ m: `${m}`, keep: S.keep.p100.monthly[m], half: S.half.p100.monthly[m], stop: S.stop.p100.monthly[m] })).filter((_, m) => m % 3 === 0),
  });
}

function drawReff() {
  const { data, B } = state;
  const S = B.M.S, H = data.years;
  const el = $("#fig-reff-chart");
  const xt = (i) => (28 * i) / YEAR;
  const two = ["keep", "stop"];
  const top = Math.max(1.3, ...two.flatMap((k) => S[k].reff.hi)) * 1.08;
  const n = S.keep.reff.med.length;
  const spec = {
    series: two.map((k) => ({ name: k, label: SC_LABEL[k], color: SCENARIO[k].color, width: k === "keep" ? 2 : 2.5, points: S[k].reff.med.map((v, i) => ({ x: xt(i), y: v })) })),
    bands: two.map((k) => ({ color: SCENARIO[k].color, opacity: k === "keep" ? 0.1 : 0.14, points: S[k].reff.med.map((_, i) => ({ x: xt(i), lo: S[k].reff.lo[i], hi: S[k].reff.hi[i] })) })),
    hlines: [{ y: 1 }],
    x: { start: 0, end: H, count: H, format: yearsTick },
    y: { start: 0, end: top, count: 4, format: (v) => nice(v, 1) },
    leftMargin: 46,
    tooltip: (p) => {
      const i = Math.min(n - 1, Math.max(0, Math.round((p.x * YEAR) / 28)));
      return tipHTML(`Month ${Math.round((28 * i) / (YEAR / 12))}`, two.map((k) => ({ label: SC_LABEL[k], color: SCENARIO[k].color, value: `${r2(S[k].reff.med[i])} (${r2(S[k].reff.lo[i])}–${r2(S[k].reff.hi[i])})` })));
    },
  };
  register(el, () => drawChart(el, spec));
  const cross = (k) => {
    const d = crossingDay(S[k].reff.med);
    return d === 0 ? "is above 1 from the start" : d == null ? `stays below 1 for all ${WORDS[H] ?? H} years` : `passes 1 after about ${monthsIn(d)} months`;
  };
  const cs = cross("stop"), ck = cross("keep");
  $("#fig-reff-caption").textContent = cs === ck
    ? `The middle of the runs ${cs} whether routine immunisation stops or is maintained.`
    : `If routine immunisation stops, the middle of the runs ${cs}; if it is maintained, it ${ck}.`;
  const idx = Array.from({ length: n }, (_, i) => i).filter((i) => i % 3 === 0);
  renderTable($("#fig-reff-table"), {
    caption: "Reproduction number: middle of the runs (95% of runs), every 12 weeks",
    columns: [{ key: "m", label: "Month" }, ...two.map((k) => ({ key: k, label: SC_LABEL[k] }))],
    rows: idx.map((i) => ({ m: `${Math.round((28 * i) / (YEAR / 12))}`, ...Object.fromEntries(two.map((k) => [k, `${r2(S[k].reff.med[i])} (${r2(S[k].reff.lo[i])}–${r2(S[k].reff.hi[i])})`])) })),
  });
}

const N_SINGLE = 8; // as the explorer draws
function drawInc() {
  const { data, B } = state;
  const S = B.M.S, D = B.M.d, H = data.years, log = state.log;
  const el = $("#fig-inc-chart");
  const two = ["keep", "stop"];
  const wx = (w) => ((w + 0.5) * 7) / YEAR;
  const W = S.keep.inc.med.length;
  const fl = (v) => (log ? Math.max(1, v) : v);
  const single = (dark) => two.flatMap((k) => (D.sample?.[k] ?? []).slice(0, N_SINGLE).map((r, i) => ({ name: `${k}-run${i}`, color: SCENARIO[k].color, width: 1, opacity: dark ? 0.55 : 0.34, points: Array.from(r, (v, w) => ({ x: wx(w), y: fl(v) })) })));
  const ymax = Math.max(1, ...two.flatMap((k) => S[k].inc.hi), ...two.flatMap((k) => (D.sample?.[k] ?? []).slice(0, N_SINGLE).map((r) => Math.max(...r))));
  const area = (k, lo, hi, opacity) => ({ color: SCENARIO[k].color, opacity, points: S[k].inc.med.map((_, w) => ({ x: wx(w), lo: fl(S[k].inc[lo][w]), hi: fl(S[k].inc[hi][w]) })) });
  const spec = {
    series: two.map((k) => ({ name: k, label: SC_LABEL[k], color: SCENARIO[k].color, width: k === "keep" ? 2 : 2.5, points: S[k].inc.med.map((v, w) => ({ x: wx(w), y: fl(v) })) })),
    bands: [area("keep", "lo", "hi", 0.08), area("keep", "q1", "q3", 0.12), area("stop", "lo", "hi", 0.1), area("stop", "q1", "q3", 0.16)],
    x: { start: 0, end: H, count: H, format: yearsTick },
    y: log
      ? { start: 1, end: ymax * 1.5, ...decades(ymax * 1.5) }
      : { start: 0, end: ymax * 1.05, count: 4, format: axisNum },
    log,
    leftMargin: 50,
    tooltip: (p) => {
      const w = Math.min(W - 1, Math.max(0, Math.round((p.x * YEAR) / 7 - 0.5)));
      return tipHTML(`Week ${w + 1} (year ${Math.floor((w * 7) / YEAR) + 1})`, two.map((k) => ({ label: `${SC_LABEL[k]}, middle`, color: SCENARIO[k].color, value: `${compact(S[k].inc.med[w])} (${rng({ lo: S[k].inc.lo[w], hi: S[k].inc.hi[w] })})` })));
    },
  };
  // single runs under the middle lines; a little stronger on the dark theme, where thin lines fade
  register(el, () => drawChart(el, { ...spec, series: [...single(document.documentElement.dataset.theme === "dark"), ...spec.series] }));
  $("#fig-inc-caption").textContent = `The highest week has between ${num(S.stop.peak.lo)} and ${num(S.stop.peak.hi)} infections if routine immunisation stops (${num(S.stop.peak.med)} in the middle run), against ${span(S.keep.peak)} if it is maintained. ${N_SINGLE} single runs are drawn for each scenario${log ? "; the vertical scale is logarithmic" : ""}.`;
  const weeks = Array.from({ length: Math.ceil(W / 4) }, (_, k) => 4 * k);
  renderTable($("#fig-inc-table"), {
    caption: "New infections per week: middle of the runs and 95% of runs, every fourth week",
    columns: [{ key: "w", label: "Week" }, ...two.flatMap((k) => [{ key: k, label: `${SC_LABEL[k]} (middle)`, format: (v) => compact(v) }, { key: `${k}r`, label: "95% of runs" }])],
    rows: weeks.map((w) => ({ w: `${w + 1}`, ...Object.fromEntries(two.flatMap((k) => [[k, S[k].inc.med[w]], [`${k}r`, rng({ lo: S[k].inc.lo[w], hi: S[k].inc.hi[w] })]])) })),
  });
}

// ------------------------------------------------------------------ 3. who: immunity today and infections, by age
function drawProfile() {
  const { B } = state;
  // shares by age: every model age group (single years under five, then five-year groups)
  const prof = B.M.d.now.profile, A = B.M.d.ages;
  const el = $("#fig-profile-chart");
  const ages = ageLabels(A), u5 = under5Groups(A);
  const spec = {
    categories: ages,
    series: PROFILE.map((p) => ({ name: p.key, label: p.label, color: p.color, opacity: p.opacity, values: prof.map((r) => r[p.key]) })),
    stacked: true,
    percent: true,
    y: { format: (v) => `${roundTo(v * 100)}%` },
    x: { label: "Age (years)" },
    leftMargin: 42,
    showLabel: (c, i, band) => i % (band >= 34 ? 1 : band >= 17 ? 2 : 4) === 0,
    tooltip: (i) => tipHTML(ageWords(A, i).replace(/^./, (c) => c.toUpperCase()), [...PROFILE.map((p) => ({ label: p.label, color: p.color, value: pct(prof[i][p.key], 1) })), { label: "Can still be infected", color: "--text-muted", value: pct(prof[i].eff_susc, 1) }]),
  };
  register(el, () => barChart(el, spec), true);
  // these shares are before maternal protection, which the model applies only when it works out R; babies under one
  // are nearly all unprotected by vaccine, so the largest share is taken over ages one and over and babies are named apart
  const older = prof.map((_, i) => i).filter((i) => A[i] >= 1);
  const worst = older.reduce((b, i) => (prof[i].eff_susc > prof[b].eff_susc ? i : b), older[0] ?? 0);
  const s = B.M.d.now.susc;
  const u5susc = weightedShare(prof.map((r) => r.eff_susc), prof.map((r) => r.population), u5);
  $("#fig-profile-caption").textContent = `Averaged over runs, ${pctPeople(u5susc)} of children under five can still be infected${A[1] !== 1 ? "" : " (babies under one included, counted as described below)"}`
    + `; the largest share of any age group from one year old is ${A[worst + 1] - A[worst] === 1 ? "among children" : "in ages"} ${ageWords(A, worst)} (${pctPeople(prof[worst].eff_susc)})`
    + `. Across runs the share of all people is between ${pctPeople(s.lo)} and ${pctPeople(s.hi)}.`
    + (A[1] !== 1 ? "" : ` Babies under one are shown before the protection they get from their mothers' antibodies, which the model counts when it works out R today: counting vaccine and past infection only, ${pctPeople(prof[0].eff_susc)} of them can be infected.`);
  renderTable($("#fig-profile-table"), {
    caption: "Immune status by age group today (share of the age group, averaged over the fitted runs)",
    columns: [{ key: "age", label: "Ages" }, ...PROFILE.map((p) => ({ key: p.key, label: p.label, format: (v) => pct(v, 1) })), { key: "eff_susc", label: "Can still be infected", format: (v) => pct(v, 1) }, { key: "population", label: "People", format: (v) => compact(v) }],
    rows: prof.map((r, i) => ({ age: ages[i], ...r })),
  });
}

function drawAge() {
  const { B } = state;
  const S = B.M.S;
  const el = $("#fig-age-chart");
  const two = ["keep", "stop"];
  // counts by age: five-year groups, with the single years under five added into 0–4
  const ages = fiveYearGroups(B.M.d.ages).labels;
  const spec = {
    categories: ages,
    series: two.map((k) => ({ name: k, label: SC_LABEL[k], color: SCENARIO[k].color, values: S[k].byAge5.map((q) => q.med), lo: S[k].byAge5.map((q) => q.lo), hi: S[k].byAge5.map((q) => q.hi) })),
    y: { format: axisNum },
    x: { label: "Age group (years)" },
    leftMargin: 46,
    showLabel: (c, i, band) => i % (band >= 34 ? 1 : band >= 17 ? 2 : 4) === 0,
    tooltip: (i) => tipHTML(`Ages ${ages[i]}`, two.map((k) => ({ label: SC_LABEL[k], color: SCENARIO[k].color, value: `${compact(S[k].byAge5[i].med)} (${rng(S[k].byAge5[i])})` }))),
  };
  register(el, () => barChart(el, spec), true);
  const top = S.stop.byAge5.map((q, i) => ({ q, i })).sort((a, b) => b.q.med - a.q.med).slice(0, 2);
  $("#fig-age-caption").textContent = `If routine immunisation stops, most infections are in ages ${top.map((t) => `${ages[t.i]} (${span(t.q)})`).join(" and ")}. `
    + `If it is maintained, those groups have ${top.map((t) => span(S.keep.byAge5[t.i])).join(" and ")}.`;
  renderTable($("#fig-age-table"), {
    caption: "Infections by age group: middle run (95% of runs)",
    columns: [{ key: "age", label: "Ages" }, ...two.map((k) => ({ key: k, label: SC_LABEL[k] })), { key: "diff", label: "Stopped minus maintained, within runs" }],
    rows: ages.map((a, i) => ({ age: a, ...Object.fromEntries(two.map((k) => [k, `${compact(S[k].byAge5[i].med)} (${rng(S[k].byAge5[i])})`])), diff: `${signed(B.M.C.stop_vs_keep.byAge5[i].med)} (${signed(B.M.C.stop_vs_keep.byAge5[i].lo)} to ${signed(B.M.C.stop_vs_keep.byAge5[i].hi)})` })),
  });
}

// ------------------------------------------------------------------ 4. how sure: what drives the range, and the data behind the start
const GROUP_PHRASE = [
  [/^Lower R₀/, (l) => `R₀ is lower ${l.match(/\(.*\)/)?.[0] ?? ""}`.trim()],
  [/^Higher R₀/, (l) => `R₀ is higher ${l.match(/\(.*\)/)?.[0] ?? ""}`.trim()],
  [/^Most immune third/, (l) => `more people are immune today ${l.match(/\(.*\)/)?.[0] ?? ""}`.trim()],
  [/^Least immune third/, (l) => `fewer people are immune today ${l.match(/\(.*\)/)?.[0] ?? ""}`.trim()],
];
const phrase = (g) => (GROUP_PHRASE.find(([re]) => re.test(g.label))?.[1](g.label) ?? lc(g.label));
function renderSens() {
  const { data, B } = state;
  const G = B.sens, H = WORDS[data.years] ?? data.years;
  // which assumption matters most: for the chance of an outbreak while maintained if it varies, otherwise for the difference
  const kinds = ["R0", "immunity"].map((kind) => G.filter((g) => g.kind === kind)).filter((gs) => gs.length > 1);
  const spread = (gs, f) => Math.max(...gs.map(f)) - Math.min(...gs.map(f));
  // the groups with the lowest and highest value; of equal highest values, the one furthest along from the lowest
  const ends = (gs, f) => {
    const lo = gs.reduce((a, g) => (f(g) < f(a) ? g : a)), max = Math.max(...gs.map(f));
    const hi = gs.filter((g) => f(g) === max).sort((a, b) => Math.abs(gs.indexOf(b) - gs.indexOf(lo)) - Math.abs(gs.indexOf(a) - gs.indexOf(lo)))[0];
    return { lo, hi };
  };
  let lead = "";
  if (kinds.length) {
    const byKeep = kinds.map((gs) => ({ gs, v: spread(gs, (g) => g.pKeep) })).sort((a, b) => b.v - a.v)[0];
    if (byKeep.v >= 0.2) {
      const { lo, hi } = ends(byKeep.gs, (g) => g.pKeep);
      lead = ` Here the chance of a large outbreak while routine immunisation is maintained depends most on ${byKeep.gs[0].kind === "R0" ? "how transmissible measles is" : "how much immunity there is today"}: ${share(hi.pKeep)} of the runs in which ${phrase(hi)}, against ${share(lo.pKeep)} of those in which ${phrase(lo)}.`;
    } else {
      const byDiff = kinds.map((gs) => ({ gs, v: spread(gs, (g) => g.diff) })).sort((a, b) => b.v - a.v)[0];
      const { lo, hi } = ends(byDiff.gs, (g) => g.diff);
      const all = G.find((g) => g.kind === "all"), diffs = kinds.flat().map((g) => g.diff);
      // a spread under a fifth of the difference over all runs is not worth calling a dependence
      if (all && byDiff.v < 0.2 * Math.abs(all.diff)) lead = ` Here what stopping adds is much the same however the runs are grouped: between ${num(Math.min(...diffs))} and ${num(Math.max(...diffs))} more infections in the middle run of each group.`;
      else lead = ` Here what stopping adds depends most on ${byDiff.gs[0].kind === "R0" ? "how transmissible measles is" : "how much immunity there is today"}: ${num(hi.diff)} more infections in the middle of the runs in which ${phrase(hi)}, against ${num(lo.diff)} in those in which ${phrase(lo)}.`;
    }
  }
  $("#fig-sens-intro").innerHTML = `Each fitted run has its own R<sub>0</sub> (how readily measles spreads with no immunity) and its own level of immunity today. Grouping the ${data.runs} runs by each shows which one the results depend on more.${esc(immunityR0Link(G))}${esc(lead)}`;
  $("#fig-sens-table").innerHTML = `<table class="mx-table sens-table">
    <caption class="visually-hidden">Measles results by what each run assumed: share of runs with a large outbreak within ${H} years, when it arrives if routine immunisation stops, and infections in the middle run, stopped against maintained</caption>
    <thead>
      <tr><th scope="col" rowspan="2">Runs in which</th><th scope="col" rowspan="2" class="num">Runs</th><th scope="colgroup" colspan="2" class="num grp">Large outbreak within ${H} years</th><th scope="col" rowspan="2" class="num">Arrives, if stopped</th><th scope="colgroup" colspan="3" class="num grp">Infections over ${H} years, middle run</th></tr>
      <tr><th scope="col" class="num">Stopped</th><th scope="col" class="num">Maintained</th><th scope="col" class="num">Stopped</th><th scope="col" class="num">Maintained</th><th scope="col" class="num">Difference</th></tr>
    </thead>
    <tbody>${G.map((g) => `<tr${g.kind === "all" ? ' class="is-all"' : ""}><th scope="row">${esc(g.label)}</th><td class="num">${g.n}</td><td class="num">${share(g.pStop)}</td><td class="num">${share(g.pKeep)}</td><td class="num">${g.arrive == null ? "–" : when(g.arrive)}</td><td class="num">${compact(g.stop)}</td><td class="num">${compact(g.keep)}</td><td class="num">${signed(g.diff)}</td></tr>`).join("")}</tbody>
  </table>`;
}

const VACCINES = [
  { key: "MCV1", label: "MCV1", color: "--cat-1" },
  { key: "MCV2", label: "MCV2", color: "--cat-1", dash: "6 4" },
  { key: "DTPCV1", label: "DTP1", color: "--chart-ink" },
  { key: "DTPCV3", label: "DTP3", color: "--chart-ink", dash: "6 4" },
];
function drawContext() {
  const { ctx, B, data } = state;
  const M = B.M;
  // ---- coverage
  const vac = VACCINES.filter((v) => ctx.coverage?.[v.key]);
  const cyears = vac.flatMap((v) => ctx.coverage[v.key].year);
  const cases = ctx.cases?.measles;
  const all = [...cyears, ...(cases?.year ?? [])];
  const [y0, y1] = all.length ? [Math.min(...all), Math.max(...all)] : [1980, 2023];
  const at = (k, yr) => { const c = ctx.coverage[k]; const i = c.year.indexOf(yr); return i < 0 ? null : c.coverage[i]; };
  const el = $("#fig-coverage-chart");
  const spec = {
    series: vac.map((v) => ({ name: v.key, label: v.label, color: v.color, dash: v.dash, points: ctx.coverage[v.key].year.map((yr, i) => ({ x: yr, y: ctx.coverage[v.key].coverage[i] })).filter((p) => p.y != null) })),
    x: { start: y0, end: y1, count: 6, format: (v) => (Number.isInteger(v) ? `${v}` : "") },
    y: { start: 0, end: 100, count: 5, format: (v) => `${v}%` },
    leftMargin: 46,
    tooltip: (p) => {
      const yr = Math.round(p.x);
      return tipHTML(`${yr}`, vac.map((v) => ({ label: v.label, color: v.color, value: at(v.key, yr) == null ? "no estimate" : `${at(v.key, yr)}%` })));
    },
  };
  register(el, () => drawChart(el, { ...spec, y: { ...spec.y, count: printing ? 2 : 5 } })); // 0, 50, 100% on the small printed chart
  const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
  renderTable($("#fig-coverage-table"), {
    caption: "WHO/UNICEF estimates of national immunisation coverage (%)",
    columns: [{ key: "yr", label: "Year" }, ...vac.map((v) => ({ key: v.key, label: v.label, format: (x) => (x == null ? "–" : `${x}%`) }))],
    rows: years.filter((yr) => vac.some((v) => at(v.key, yr) != null)).map((yr) => Object.fromEntries([["yr", `${yr}`], ...vac.map((v) => [v.key, at(v.key, yr)])])),
  });

  // ---- reported measles cases (WHO)
  const caseAt = (yr) => { if (!cases) return undefined; const i = cases.year.indexOf(yr); return i < 0 ? undefined : cases.cases[i]; };
  const cel = $("#fig-cases-chart");
  const vals = years.map((yr) => caseAt(yr) ?? null);
  const reported = vals.filter((v) => v != null);
  const cspec = {
    categories: years.map(String),
    series: [{ name: "measles", label: "Reported measles cases", color: "--cat-1", values: vals }],
    showLabel: (c, i, band) => +c % (band >= 9 ? 5 : 10) === 0,
    leftMargin: 46,
    note: !reported.length ? "No reports in WHO data" : reported.every((v) => v === 0) ? "No cases reported" : null,
    y: reported.some((v) => v > 0) ? { ...niceDomain(0, Math.max(...reported), 2), format: axisNum } : { lo: 0, hi: 1, ticks: [0], format: () => "0" },
    tooltip: (i) => tipHTML(`${years[i]}`, [{ label: "Reported measles cases", color: "--cat-1", value: vals[i] == null ? "no report" : nice(vals[i]) }]),
  };
  register(cel, () => barChart(cel, cspec), true);
  renderTable($("#fig-cases-table"), {
    caption: "Measles cases reported to WHO per year (– means no report)",
    columns: [{ key: "yr", label: "Year" }, { key: "n", label: "Reported cases", format: (v) => (v == null ? "–" : nice(v)) }],
    rows: years.filter((yr) => caseAt(yr) !== undefined).map((yr) => ({ yr: `${yr}`, n: caseAt(yr) ?? null })),
  });

  // ---- modelled infections against reported cases, from the site's earlier year-by-year reconstruction, on one logarithmic axis
  const h = M.rs?.history, hel = $("#fig-history-chart");
  const now = M.d.now;
  if (!h) {
    hel.innerHTML = `<p class="chart-error">The year-by-year history is not available for this setting.</p>`;
    forget(hel);
    $("#fig-history-caption").textContent = "";
    $("#fig-history-table").innerHTML = "";
    return;
  }
  const fl = (v) => Math.max(1, v);
  const top = Math.max(10, ...h.infections_hi, ...h.reported.filter((v) => v != null));
  const hspec = {
    series: [{ name: "model", label: "Modelled infections", color: "--cat-1", width: 2, points: h.years.map((yr, i) => ({ x: yr, y: fl(h.infections_med[i]) })) }],
    bands: [{ color: "--cat-1", opacity: 0.16, points: h.years.map((yr, i) => ({ x: yr, lo: fl(h.infections_lo[i]), hi: fl(h.infections_hi[i]) })) }],
    scatter: [{ name: "reported", color: "--chart-ink", radius: 3.5, points: h.years.map((yr, i) => ({ x: yr, y: h.reported[i] })).filter((p) => p.y != null && p.y >= 1) }],
    x: { start: h.years[0], end: h.years.at(-1), count: 5, format: (v) => (Number.isInteger(v) ? `${v}` : "") },
    y: { start: 0.7, end: 10 ** Math.ceil(Math.log10(top)), ...decades(10 ** Math.ceil(Math.log10(top))) },
    log: true,
    leftMargin: 46,
    tooltip: (p) => {
      const i = Math.min(h.years.length - 1, Math.max(0, Math.round(p.x) - h.years[0]));
      return tipHTML(`${h.years[i]}`, [
        { label: "Modelled infections", color: "--cat-1", value: `${compact(h.infections_med[i])} (${compact(h.infections_lo[i])} to ${compact(h.infections_hi[i])})` },
        { label: "Reported cases", color: "--chart-ink", value: h.reported[i] == null ? "no report" : nice(h.reported[i]) },
      ]);
    },
  };
  register(hel, () => drawChart(hel, hspec));
  const ipy = now.infections_per_year, rep = now.reported_per_year, imp = now.implied_reporting;
  const place = inText(data.name);
  let cap;
  if (!ipy) cap = "";
  else if (rep == null) cap = `Over the last 10 years the model has ${span(ipy)} measles infections a year in ${place}; reported cases are not available for comparison.`;
  else if (rep < 1) cap = `Over the last 10 years almost no measles cases were reported in ${place}, and the model has no measles circulating: about ${num(ipy.med)} infections a year, those it introduces.`;
  else cap = `Over the last 10 years the model has ${span(ipy)} measles infections a year in ${place} (${num(ipy.med)} in the middle run), against ${num(rep)} reported cases a year: about ${pctSmall(imp?.med)} of infections reported (${pctSmall(imp?.lo)} to ${pctSmall(imp?.hi)}).`;
  $("#fig-history-caption").textContent = cap;
  renderTable($("#fig-history-table"), {
    caption: "Measles by year: cases reported to WHO, and infections in the site's earlier year-by-year reconstruction (middle and 95% of runs)",
    columns: [{ key: "yr", label: "Year" }, { key: "rep", label: "Reported cases", format: (v) => (v == null ? "–" : nice(v)) }, { key: "med", label: "Modelled infections (middle)", format: (v) => compact(v) }, { key: "r", label: "95% of runs" }],
    rows: h.years.map((yr, i) => ({ yr: `${yr}`, rep: h.reported[i], med: h.infections_med[i], r: `${compact(h.infections_lo[i])} to ${compact(h.infections_hi[i])}` })),
  });
}

// ------------------------------------------------------------------ 5. this setting among the 13
function drawAmong() {
  const { data, B } = state;
  const A = B.among;
  const el = $("#fig-among-chart");
  if (!A.me) return;
  // R on a logarithmic scale (it is a ratio, and most settings sit between 0.5 and 1.5): ticks at 0.5, 1, 2, 4 ...
  const rLo = Math.min(0.5, ...A.rows.map((r) => r.reff.lo * 0.95)), rHi = Math.max(2.1, ...A.rows.map((r) => r.reff.hi * 1.05));
  const rTicks = [0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32].filter((t) => t >= rLo && t <= rHi);
  const draw = () => {
    const narrow = el.clientWidth < 520;
    rowsChart(el, {
      emphasis: true,
      rows: A.rows.map((r) => ({ id: r.iso, label: shortName(r.iso, r.name, narrow), sel: r.sel, name: r.name, v: { reff: r.reff, p: { a: r.pKeep, b: r.pStop } }, src: r })),
      panels: [
        {
          key: "reff", title: "R today", kind: "interval", color: "--cat-1", weight: 1.3,
          x: { lo: rLo, hi: rHi, log: true, ticks: rTicks, format: (v) => `${v}` }, vline: { x: 1 },
          tooltip: (r) => tipHTML(r.name, [{ label: "R today, middle run", color: r.sel ? "--cat-1" : "--chart-crosshair", value: r2(r.src.reff.med) }, { label: "95% of runs", color: "--text-muted", value: `${r2(r.src.reff.lo)}–${r2(r.src.reff.hi)}` }, { label: "Above 1 in", color: "--text-muted", value: `${share(r.src.pAbove)} of runs` }]),
        },
        {
          key: "p", title: narrow ? "Within 2 years" : "Large outbreak within 2 years", kind: "pair", pairColors: ["--sc-baseline", "--sc-disruption"], weight: 1,
          x: { lo: 0, hi: 1, ticks: narrow ? [0, 1] : [0, 0.5, 1], format: (v) => `${roundTo(100 * v)}%` },
          tooltip: (r) => tipHTML(`${r.name}: large outbreak within 2 years`, [{ label: "Maintained", color: "--sc-baseline", value: `${share(r.src.pKeep)} of runs` }, { label: "Stopped", color: "--sc-disruption", value: `${share(r.src.pStop)} of runs` }]),
        },
      ],
    });
  };
  register(el, draw, true);
  $("#fig-among-legend").innerHTML = keyHTML("key-dot", "background:var(--cat-1)", `${data.name}: R today`)
    + keyHTML("key-dot", "background:var(--chart-crosshair)", "Other settings")
    + keyHTML("key-dash", "border-top-color:var(--chart-threshold)", "R = 1")
    + keyHTML("key-dot", "background:var(--sc-baseline)", "Outbreak within 2 years: maintained")
    + keyHTML("key-dot", "background:var(--sc-disruption)", "stopped");
  const place = inText(data.name), me = A.me;
  const Place = place[0].toUpperCase() + place.slice(1);
  const chance = me.pStop >= 1 && A.tied > 0
    ? `${Place} is one of ${A.tied + 1} settings where the model has a large measles outbreak within two years in every run if routine immunisation stops`
    : `${Place} ranks ${A.tied > 0 ? "joint " : ""}${ordinal(A.rank)} of the ${A.n} settings on the chance of a large measles outbreak within two years if routine immunisation stops (${freqRuns(me.pStop)}; 1st is the most likely)`;
  $("#fig-among-caption").textContent = `${chance}. If it is maintained the chance is ${n100(me.pKeep)} in 100. Of the ${A.n} settings, it has the ${A.rankR === 1 ? "" : `${ordinal(A.rankR)} `}highest R today (95% of runs between ${r2(me.reff.lo)} and ${r2(me.reff.hi)}).`;
  renderTable($("#fig-among-table"), {
    caption: `Measles in the ${A.n} settings: R today (middle run and 95% of runs) and the share of runs with a large outbreak within two years`,
    columns: [{ key: "name", label: "Setting" }, { key: "r", label: "R today" }, { key: "above", label: "R above 1 in", format: share }, { key: "stop", label: "Outbreak within 2 years, stopped", format: share }, { key: "keep", label: "Maintained", format: share }],
    rows: A.rows.map((r) => ({ name: r.sel ? `${r.name} (this brief)` : r.name, r: `${r2(r.reff.med)} (${r2(r.reff.lo)}–${r2(r.reff.hi)})`, above: r.pAbove, stop: r.pStop, keep: r.pKeep })),
  });
}

// ------------------------------------------------------------------ 6. diphtheria and pertussis (experimental)
function renderExperimental() {
  const { data, B, recon } = state;
  const H = WORDS[data.years] ?? data.years;
  const host = $("#brief-exp");
  for (const el of charts.keys()) if (host.contains(el)) forget(el); // the previous country's charts go with their elements
  host.innerHTML = B.exp.map((x) => {
    const r = x.reff, d = x.u5diff;
    const circ = recon?.settings?.[`${data.iso}_${x.id}`]?.circulating_now;
    const rNote = circ && r.lo > 0.9 && r.hi < 1.1 ? "close to 1, as for any infection that circulates all the time" : x.pA <= 0 ? "below 1 in every run" : x.pA >= 1 ? "above 1 in every run" : `above 1 in ${share(x.pA)} of runs`;
    const more = d.lo >= -0.5 ? `${span(d)} more` : span(d);
    return `
    <article class="card exp-card" aria-labelledby="exp-${x.id}-t">
      <header class="card-header"><span class="disease-dot" style="background:var(${x.color})" aria-hidden="true"></span><h3 class="card-title" id="exp-${x.id}-t">${esc(x.label)}</h3><span class="brief-tag brief-tag-exp">Experimental</span></header>
      <div class="card-body">
        <dl class="exp-facts">
          <div><dt>R today</dt><dd><span class="exp-v">${dash(r, r2)}</span> <span class="exp-note">middle run ${r2(r.med)}; ${esc(rNote)}</span></dd></div>
          <div><dt id="exp-${x.id}-u5">Infections in children under five over ${H} years</dt>
            <dd><div class="chart chart-exp" id="exp-${x.id}-chart" role="img" aria-labelledby="exp-${x.id}-u5 exp-${x.id}-u5v"></div>
              <span class="exp-note" id="exp-${x.id}-u5v">Maintained <b>${esc(span(x.u5keep))}</b>; stopped <b>${esc(span(x.u5stop))}</b> (95% of runs)</span></dd></div>
          <div><dt>What stopping adds in under-fives</dt><dd><span class="exp-v">${esc(more)}</span> <span class="exp-note">${esc(num(d.med))} in the middle run; more in ${esc(freqRuns(x.pMoreU5))}</span></dd></div>
        </dl>
        <p class="exp-why"><strong>Why experimental.</strong> ${esc(x.why)}</p>
        <p class="exp-link no-print"><a href="explore.html?c=${data.iso}&amp;d=${x.id}">Open ${esc(lc(x.label))} in the scenario explorer<span aria-hidden="true"> →</span></a></p>
      </div>
    </article>`;
  }).join("");
  for (const x of B.exp) {
    const el = $(`#exp-${x.id}-chart`);
    const dom = niceDomain(0, Math.max(x.u5keep.hi, x.u5stop.hi, 1), 3);
    const spec = {
      rows: [
        { id: "keep", label: SC_LABEL.keep, color: SCENARIO.keep.color, v: { u5: x.u5keep } },
        { id: "stop", label: SC_LABEL.stop, color: SCENARIO.stop.color, v: { u5: x.u5stop } },
      ],
      panels: [{
        key: "u5", kind: "interval", x: { lo: 0, hi: dom.hi, ticks: dom.ticks, format: axisNum },
        tooltip: (r) => tipHTML(`${x.label}, under-fives, ${lc(r.label)}`, [{ label: "Middle run", color: r.color, value: compact(r.v.u5.med) }, { label: "Half of runs", color: "--text-muted", value: rng({ lo: r.v.u5.q1, hi: r.v.u5.q3 }) }, { label: "95% of runs", color: "--text-muted", value: rng(r.v.u5) }]),
      }],
      labelWidth: 84,
    };
    register(el, () => rowsChart(el, spec), true);
  }
  renderTable($("#brief-exp-table"), {
    caption: `Diphtheria and pertussis (experimental): R today, and infections in children under five over ${H} years (middle run and 95% of runs)`,
    columns: [{ key: "label", label: "Disease" }, { key: "r", label: "R today" }, { key: "keep", label: "Under-fives, maintained" }, { key: "stop", label: "Under-fives, stopped" }, { key: "diff", label: "Stopped minus maintained, within runs" }, { key: "more", label: "More in", format: (v) => `${share(v)} of runs` }],
    rows: B.exp.map((x) => ({ label: x.label, r: `${r2(x.reff.med)} (${r2(x.reff.lo)}–${r2(x.reff.hi)})`, keep: `${compact(x.u5keep.med)} (${rng(x.u5keep)})`, stop: `${compact(x.u5stop.med)} (${rng(x.u5stop)})`, diff: `${signed(x.u5diff.med)} (${signed(x.u5diff.lo)} to ${signed(x.u5diff.hi)})`, more: x.pMoreU5 })),
  });
}

// ------------------------------------------------------------------ plan for your own population; methods and limits
function renderPlan() {
  const { data } = state;
  const href = `explore.html?c=${data.iso}&d=measles&pop=100000`;
  $("#brief-plan-text").innerHTML = `A national run is not a local forecast. Outbreaks start in the districts, towns and camps where immunity is lowest, and a population of 100,000 behaves differently from one of ${esc(compact(state.B.M.d.population, 2))}. `
    + `In the scenario explorer you can set the size of a region, district or camp in ${esc(inText(data.name))}, add a local immunity gap (children counted as vaccinated nationally who were in fact missed), run a catch-up campaign, and print the result as a brief like this one.`;
  $("#brief-plan-link").href = href;
  $("#brief-plan-url").textContent = new URL(href, location.href).href;
}

function renderMethods() {
  const { data, meta, overview, B } = state;
  const p = meta.provenance, d = B.M.d;
  const H = WORDS[data.years] ?? data.years;
  const uk = overview.rows.find((r) => r.iso === "GBR" && r.disease === "measles")?.reff;
  const items = [
    `<strong>Model.</strong> PREVAIL ${esc(p.prevail_version)}, the Jameel Institute's stochastic, age-structured transmission model. Starting immunity comes from a calibration to serosurveys (blood-sample surveys of who carries antibodies), run through the history of vaccination and infection to the start of ${d.year_start ?? 2026}.`,
    `<strong>Scenarios.</strong> Routine immunisation maintained at the latest reported coverage (${d.coverage_year}), halved, or stopped for ${H} years; ${data.introduced[0]?.n ?? 10} infections introduced each year; no campaigns (those are in the scenario explorer). A large outbreak is more than 1 in 100 people infected within 12 months.`,
    `<strong>Uncertainty.</strong> ${data.runs} runs of each scenario. Each starts from one fitted run (a run of the model through this setting's history, from the calibration), with its own transmissibility (R<sub>0</sub> ${r2(d.R0.lo)} to ${r2(d.R0.hi)} here), its own vaccine protection and its own starting immunity. Scenarios share these run for run, so differences are taken within runs. Ranges hold the middle 95% of runs.`,
    `<strong>Benchmark.</strong> ${uk ? `For measles in the United Kingdom the fitted runs give an R of ${r2(uk.lo)} to ${r2(uk.hi)}; the UK Health Security Agency's 2023 risk assessment gives R 0.48 to 0.83 for England outside London and 0.92 to 1.63 for London, across its assumptions about how many children recorded as unvaccinated were in fact vaccinated.` : "Measles has been compared with one independent estimate, the UK Health Security Agency's 2023 risk assessment for England."} Where a setting has no serosurvey of its own for a disease, the fit borrows from countries that do. Diphtheria and pertussis are experimental.`,
    `<strong>Limits.</strong> One well-mixed national population: real outbreaks start in pockets of low immunity, so they can be smaller and more local than a national run, and arrive sooner in those pockets. Counts are model infections, not reported cases, and deaths are not modelled. Projections hold births, deaths and the age structure fixed and have no migration. Infection never quite dies out in the model, because fractions of a person stay infectious. Vaccine parameters are PREVAIL's.`,
    `<strong>More.</strong> <a href="methods.html">Methods and limitations</a>; other assumptions, populations and campaigns in the <a href="explore.html?c=${data.iso}">scenario explorer</a>.`,
  ];
  $("#brief-methods").innerHTML = items.map((s) => `<li>${s}</li>`).join("");
  const url = `${location.origin}${location.pathname}?c=${data.iso}`;
  $("#brief-cite").innerHTML = `<strong>Suggested citation.</strong> Jameel Institute Crisis Vaccination Planner (JICVP). Country brief: ${esc(data.name)} (prototype). Jameel Institute, Imperial College London; model data ${esc(fmtDate(meta.worlds?.generated ?? overview.generated))}. <span class="brief-url">${esc(url)}</span>`;
}

// ------------------------------------------------------------------ load and render
function renderAll() {
  renderHeader();
  renderSituation();
  renderMessages();
  drawOut();
  drawReff();
  drawInc();
  drawProfile();
  drawAge();
  renderSens();
  drawContext();
  drawAmong();
  renderExperimental();
  renderPlan();
  renderMethods();
}

async function load(iso) {
  const seq = ++state.seq;
  window.__briefReady = false;
  const doc = $("#brief");
  doc.setAttribute("aria-busy", "true");
  doc.classList.add("is-stale");
  $("#brief-status").textContent = "";
  try {
    const [data, ctx] = await Promise.all([loadCountry(iso), loadContext(iso)]);
    if (seq !== state.seq) return;
    if (!data.diseases?.measles) throw new Error("no measles results for this setting");
    const M = deriveMeasles(data, state.recon);
    const B = { M, sens: sensitivity(M.d, data.years), among: among(state.overview, iso), exp: experimental(state.meta, data, state.overview) };
    Object.assign(state, { iso, data, ctx, B });
    writeParams({ c: iso }, { c: DEFAULT });
    renderAll();
    window.__briefReady = true;
  } catch (e) {
    console.error(e);
    $("#brief-status").textContent = `Could not load the brief for ${iso}: ${e.message}`;
  } finally {
    if (seq === state.seq) {
      doc.classList.remove("is-stale");
      doc.setAttribute("aria-busy", "false");
    }
  }
}

async function main() {
  try {
    const [meta, overview, recon] = await Promise.all([loadMeta(), loadOverview(), loadWorlds()]);
    Object.assign(state, { meta, overview, recon });
    const want = (readParams().get("c") ?? "").toUpperCase();
    const iso = meta.countries.some((c) => c.iso === want) ? want : DEFAULT;
    const sel = $("#brief-country-select");
    sel.innerHTML = countryOptions(meta, iso);
    sel.addEventListener("change", () => load(sel.value));
    $("#brief-toolbar").addEventListener("submit", (e) => e.preventDefault());
    buildStatic();
    $("#fig-inc-log").addEventListener("change", (e) => { state.log = e.target.checked; if (state.B) drawInc(); });
    $("#brief-print").addEventListener("click", () => { enterPrint(); window.print(); });
    $("#brief-csv").addEventListener("click", () => {
      if (!state.B) return;
      const { data, ctx, B } = state;
      const p = meta.provenance, date = meta.worlds?.generated ?? overview.generated;
      downloadCSV(`jicvp-brief-${data.iso.toLowerCase()}-${date}.csv`, CSV_HEADER, briefRows(data, recon, ctx, B),
        `JICVP country brief data (prototype; planning scenarios, not forecasts): ${data.name} (${data.iso}). PREVAIL ${p.prevail_version} (${String(p.prevail_sha).slice(0, 7)}), model data ${date}. `
        + `${data.years} years; ${data.introduced.map((i) => i.n).join(",")} infections introduced on day ${data.introduced.map((i) => i.day).join(",")}; ${data.runs} runs per scenario, each from one fitted run (its own R0, vaccine protection and starting immunity), paired across scenarios. `
        + "Scenarios: keep = routine immunisation maintained, half = halved, stop = stopped. A large outbreak is more than 1% of people infected within 12 months. Infections are model infections, not reported cases. value is the median across runs where a range is given; lower_95 and upper_95 are the 2.5% and 97.5% points, lower_50 and upper_50 the quartiles; contrasts are differences within runs. "
        + "Measles has been compared with one benchmark (the United Kingdom); diphtheria and pertussis are experimental.");
    });
    await load(iso);
  } catch (e) {
    console.error(e);
    $("#brief-status").textContent = `Could not load the country briefs: ${e.message}`;
  }
}
main();
