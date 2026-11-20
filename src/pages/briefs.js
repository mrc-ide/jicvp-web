// Country briefs: a printable, situation-report style brief per setting, built from the precomputed runs
// (data/precomputed/<ISO>.json), the cross-setting overview and the WHO / WPP context. Replaces the old Shiny app's
// "Disease Comparison" tab and its 0-100 risk score with transparent, paired comparisons of the three scenarios.
import {
  $, $$, AGE_GROUPS, SCENARIO, compact, countryOptions, downloadCSV, esc, initPage, loadContext, loadCountry, loadMeta,
  loadOverview, nice, onRedraw, pct, readParams, signed, writeParams,
} from "../common.js";
import { drawChart, renderTable, setLegend, tipHTML } from "../charts.js";
import { axisNum, barChart, hideTip, niceDomain, rankStrip } from "../briefs/svg.js";
import { deriveBrief, keyMessages, ordinal } from "../briefs/derive.js";
import { CSV_HEADER, briefRows } from "../briefs/csv.js";

initPage("briefs");

const DEFAULT = "PSE";
const SC = ["keep", "half", "stop"];
const SC_LABEL = { keep: "Maintained", half: "Halved", stop: "Stopped" };
const state = { iso: null, meta: null, overview: null, data: null, ctx: null, D: null, linear: false, drift: "susc", seq: 0 };
const lc = (s) => s.toLowerCase();
const fmtDate = (s) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "–");
const yearsTick = (v) => (Math.abs(v - Math.round(v)) > 1e-6 ? "" : v === 0 ? "0" : `${v} y`);
const pctTick = (v) => `${Math.round(v * 100)}%`;
const range = (q, f = compact) => (q ? `${f(q.lo)} to ${f(q.hi)}` : "–");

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
    timers.set(el, setTimeout(() => { const d = charts.get(el); if (d) safeDraw(el, d); }, 120));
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
function redrawAll() {
  hideTip();
  for (const [el, draw] of charts) safeDraw(el, draw);
}
let pending = 0;
function scheduleRedraw() {
  if (pending) return;
  pending = requestAnimationFrame(() => { pending = 0; if (state.D) redrawAll(); });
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
  if (state.D) redrawAll();
}
function exitPrint() {
  if (!printing) return;
  printing = false;
  const root = document.documentElement;
  if (savedTheme) root.setAttribute("data-theme", savedTheme); else root.removeAttribute("data-theme");
  root.classList.remove("brief-print");
  if (state.D) redrawAll();
}
addEventListener("beforeprint", enterPrint);
addEventListener("afterprint", exitPrint);
matchMedia("print").addEventListener?.("change", (e) => (e.matches ? enterPrint() : exitPrint()));
window.__briefPrint = { enter: enterPrint, exit: exitPrint }; // for tests (emulated print media)

// ------------------------------------------------------------------ layout that depends only on the disease list
function buildPanels(meta) {
  const panels = (row, cls) => {
    $(`#fig-${row}-panels`).innerHTML = meta.diseases.map((d) => `
      <figure class="sm">
        <figcaption class="sm-title" id="fig-${row}-${d.id}-t"><span class="disease-dot" style="background:var(--cat-${meta.diseases.indexOf(d) + 1})"></span>${esc(d.label)}</figcaption>
        <div class="chart ${cls}" id="fig-${row}-${d.id}" role="img" aria-labelledby="fig-${row}-title fig-${row}-${d.id}-t" aria-describedby="fig-${row}-read"></div>
      </figure>`).join("");
  };
  panels("weekly", "chart-weekly");
  panels("yearly", "chart-yearly");
  panels("profile", "chart-profile");
  panels("drift", "chart-drift");
  $("#fig-cases-panels").innerHTML = meta.diseases.map((d, i) => `
    <figure class="sm sm-row">
      <figcaption class="sm-title" id="fig-cases-${d.id}-t"><span class="disease-dot" style="background:var(--cat-${i + 1})"></span>${esc(d.label)}</figcaption>
      <div class="chart chart-cases" id="fig-cases-${d.id}" role="img" aria-labelledby="fig-cases-title fig-cases-${d.id}-t" aria-describedby="fig-cases-read"></div>
    </figure>`).join("");

  setLegend($("#fig-weekly-legend"), [
    { label: SC_LABEL.keep, color: SCENARIO.keep.color },
    { label: SC_LABEL.half, color: SCENARIO.half.color, kind: "dash" },
    { label: SC_LABEL.stop, color: SCENARIO.stop.color },
    { label: "95% interval", color: "--sc-baseline", kind: "band" },
  ]);
  setLegend($("#fig-yearly-legend"), [
    { label: "Stopped minus maintained", color: SCENARIO.stop.color, kind: "box" },
    { label: "Halved minus maintained", color: SCENARIO.half.color, kind: "box" },
  ]);
  $("#fig-yearly-legend").insertAdjacentHTML("beforeend", `<li><i class="key key-ci" aria-hidden="true"></i>95% interval</li>`);
  setLegend($("#fig-profile-legend"), [
    { label: "Susceptible", color: "--imm-susceptible", kind: "box" },
    { label: "Protected by vaccination", color: "--imm-vaccine", kind: "box" },
    { label: "Immune after infection", color: "--imm-infection", kind: "box" },
    { label: "Vaccinated and infected", color: "--imm-both", kind: "box" },
  ]);
  $("#fig-profile-legend").insertAdjacentHTML("beforeend", `<li><i class="key key-dash" style="border-top-color:var(--chart-threshold)"></i>Threshold 1/R0</li>`);
  setLegend($("#fig-coverage-legend"), [
    { label: "MCV1", color: "--cat-1" },
    { label: "MCV2", color: "--cat-1", kind: "dash" },
    { label: "DTP1", color: "--chart-ink" },
    { label: "DTP3", color: "--chart-ink", kind: "dash" },
  ]);
}

// ------------------------------------------------------------------ header, messages, cards
function renderHeader() {
  const { data, meta, D, overview } = state;
  $("#brief-country").textContent = data.name;
  document.title = `${data.name} · Country brief · JICVP`;
  $$('[data-brief="country"]').forEach((e) => (e.textContent = data.name));
  const facts = [
    ["Population (model)", compact(D[0].pop)],
    ["Horizon", `${data.years} years from the start`],
    ["Introductions", `${data.introduced.map((i) => i.n).join(", ")} infections on day ${data.introduced.map((i) => i.day).join(", ")}`],
    ["Runs", `${data.runs} per scenario`],
    ["Model data", fmtDate(meta.provenance.exported ?? overview.generated)],
  ];
  $("#brief-facts").innerHTML = facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("");
}

function renderMessages() {
  $("#brief-messages").innerHTML = keyMessages(state.D, state.data.name).map((m) => `<li>${m}</li>`).join("");
}

function renderCards() {
  const { D, data } = state;
  $("#brief-cards").innerHTML = D.map((x) => {
    const outbreak = x.reffNow > 1;
    const u5rel = x.u5stop.med / x.u5keep.med - 1;
    const half = x.halfSaves;
    const halfLine = half.med > 0
      ? `${compact(half.med)} <span class="dz-unit">averted vs stopping</span>`
      : `No clear saving`;
    const halfSub = [
      x.halfShare != null && x.extra.lo > 0 && x.halfShare >= 0 && x.halfShare <= 1.05 ? `about ${pct(Math.min(1, x.halfShare))} of the extra` : null,
      `95% interval ${range(half)}`,
    ].filter(Boolean).join(" · ");
    return `
    <article class="dz-card" aria-labelledby="card-${x.id}">
      <header class="dz-head"><span class="disease-dot" style="background:var(${x.color})"></span><h3 id="card-${x.id}">${esc(x.label)}</h3><span class="dz-r0">R0 ${x.R0}</span></header>
      <dl class="dz-row">
        <dt>Outbreak potential now</dt>
        <dd class="dz-value">${outbreak ? "Yes" : "Not at present"} <span class="dz-unit">· Reff ${nice(x.reffNow, 1)}</span></dd>
        <dd class="dz-sub">${pct(x.effSusc)} effectively susceptible; outbreak threshold (1/R0) ${pct(x.threshold, 1)}</dd>
      </dl>
      <dl class="dz-row dz-key">
        <dt>Extra infections over five years if routine immunisation stops</dt>
        <dd class="dz-value dz-big">${x.extra.med > 0 ? signed(x.extra.med) : compact(x.extra.med)}</dd>
        <dd class="dz-sub">95% interval ${range(x.extra)} · <strong>${nice(x.extra100k.med)}</strong> per 100,000</dd>
      </dl>
      <dl class="dz-row">
        <dt>Infections in children under five</dt>
        <dd class="dz-value">${compact(x.u5keep.med)} <span class="dz-arrow" aria-hidden="true">→</span><span class="visually-hidden"> to </span> ${compact(x.u5stop.med)}</dd>
        <dd class="dz-sub">maintained → stopped (${u5rel >= 0 ? "+" : "−"}${pct(Math.abs(u5rel))})</dd>
      </dl>
      <dl class="dz-row">
        <dt>Keeping routine immunisation at half its level</dt>
        <dd class="dz-value">${halfLine}</dd>
        <dd class="dz-sub">${halfSub}</dd>
      </dl>
      <dl class="dz-row">
        <dt>Rank among the ${x.nSettings} settings</dt>
        <dd class="dz-value">${ordinal(x.rank)} <span class="dz-unit">of ${x.nSettings}</span></dd>
        <dd class="dz-sub">by extra infections per 100,000 if routine immunisation stops</dd>
      </dl>
      <p class="dz-link no-print"><a href="explore.html?c=${data.iso}&amp;d=${x.id}">Open ${esc(lc(x.label))} in the scenario explorer<span aria-hidden="true"> →</span></a></p>
    </article>`;
  }).join("");
}

// ------------------------------------------------------------------ 3. ranking strip
function renderRank() {
  const { D, data, overview } = state;
  const el = $("#fig-rank-chart");
  const max = Math.max(...overview.rows.map((r) => r.extraStopPer100k.med), ...D.map((x) => x.extra100k.hi));
  const spec = {
    rows: D.map((x) => ({
      id: x.id,
      label: x.label,
      color: x.color,
      points: x.ranked.map((r, i) => ({ iso: r.iso, name: r.name, v: r.extraStopPer100k.med, rank: i + 1 })).filter((p) => p.iso !== data.iso),
      sel: { iso: data.iso, name: data.name, v: x.extra100k.med, lo: x.extra100k.lo, hi: x.extra100k.hi, rank: x.rank, label: `${data.name} · ${ordinal(x.rank)} of ${x.nSettings}` },
    })),
    x: { max, format: axisNum },
    tooltip: (row, p) => tipHTML(p.name, [
      { label: `${row.label}, extra per 100,000`, color: row.color, value: nice(p.v) },
      { label: "Rank", color: "--text-muted", value: `${ordinal(p.rank)} of ${D[0].nSettings}` },
    ]),
  };
  register(el, () => rankStrip(el, spec), true);
  $("#fig-rank-legend").innerHTML = `<li><i class="key key-sel" aria-hidden="true"></i>${esc(data.name)}, with 95% interval</li><li><i class="key key-ring" aria-hidden="true"></i>Other settings</li>`;
  const names = [...new Map(overview.rows.map((r) => [r.iso, r.name]))].sort((a, b) => a[1].localeCompare(b[1]));
  renderTable($("#fig-rank-table"), {
    caption: "Extra infections per 100,000 over five years if routine immunisation stops (median), and rank among settings",
    columns: [{ key: "name", label: "Setting" }, ...D.map((x) => ({ key: x.id, label: x.label }))],
    rows: names.map(([iso, name]) => {
      const r = { name: iso === data.iso ? `${name} (this brief)` : name };
      D.forEach((x) => {
        const i = x.ranked.findIndex((o) => o.iso === iso);
        r[x.id] = i < 0 ? "–" : `${nice(x.ranked[i].extraStopPer100k.med)} (${ordinal(i + 1)})`;
      });
      return r;
    }),
  });
}

// ------------------------------------------------------------------ 4. weekly infections, yearly contrasts
function renderWeekly() {
  const { D } = state;
  const log = !state.linear;
  const xw = (w) => (7 * (w + 1)) / 365;
  const maxOf = (x) => Math.max(...SC.map((s) => Math.max(...x.d.scenarios[s].inc.hi)));
  const shared = Math.max(...D.map(maxOf));
  $("#fig-weekly-scale").textContent = log
    ? "The y-axis is logarithmic (each gridline is ten times the one below) and shared across diseases, so both the first wave and later resurgences are visible."
    : "The y-axis is linear and each disease has its own scale; the first wave dominates, so later differences are easier to see on the logarithmic scale.";
  for (const x of D) {
    const el = $(`#fig-weekly-${x.id}`);
    const S = x.d.scenarios;
    const W = S.keep.inc.med.length;
    const fl = (v) => (log ? Math.max(1, v) : v);
    const top = log ? shared * 1.4 : maxOf(x) * 1.05;
    const spec = {
      series: SC.map((s) => ({ name: s, label: SC_LABEL[s], color: SCENARIO[s].color, dash: SCENARIO[s].dash, points: S[s].inc.med.map((v, w) => ({ x: xw(w), y: fl(v) })) })),
      bands: SC.map((s) => ({ color: SCENARIO[s].ribbon, opacity: 1, points: S[s].inc.med.map((_, w) => ({ x: xw(w), lo: fl(S[s].inc.lo[w]), hi: fl(S[s].inc.hi[w]) })) })),
      x: { start: 0, end: xw(W - 1), format: yearsTick, count: 5 },
      y: log
        ? { start: 1, end: top, count: 6, format: (v) => { const l = Math.log10(v); return Math.abs(l - Math.round(l)) < 1e-6 ? axisNum(v) : ""; } }
        : { start: 0, end: top, count: 4, format: axisNum },
      log,
      leftMargin: 46,
      tooltip: (p) => {
        const w = Math.min(W - 1, Math.max(0, Math.round((p.x * 365) / 7) - 1));
        return tipHTML(`${x.label} · week ${w + 1} (year ${Math.floor((w * 7) / 365) + 1})`,
          SC.map((s) => ({ label: SC_LABEL[s], color: SCENARIO[s].color, value: compact(S[s].inc.med[w]) })));
      },
    };
    register(el, () => drawChart(el, spec));
  }
  const weeks = Array.from({ length: Math.ceil(D[0].d.scenarios.keep.inc.med.length / 4) }, (_, k) => 4 * k);
  renderTable($("#fig-weekly-table"), {
    caption: "New infections per week (median across runs), every fourth week. Intervals are in the CSV download.",
    columns: [{ key: "week", label: "Week" }, ...D.flatMap((x) => SC.map((s) => ({ key: `${x.id}_${s}`, label: `${x.label}, ${lc(SC_LABEL[s])}`, format: (v) => compact(v) })))],
    rows: weeks.map((w) => {
      const r = { week: `${w + 1}` };
      D.forEach((x) => SC.forEach((s) => (r[`${x.id}_${s}`] = x.d.scenarios[s].inc.med[w])));
      return r;
    }),
  });
}

function renderYearly() {
  const { D } = state;
  for (const x of D) {
    // each disease on its own scale: in some settings one disease's timing is so uncertain that a shared axis would
    // flatten the others
    const all = ["stop_vs_keep", "half_vs_keep"].flatMap((k) => x.d.contrasts[k].yearly.flatMap((q) => [q.lo, q.hi, q.med]));
    const dom = niceDomain(Math.min(...all), Math.max(...all), 4);
    const el = $(`#fig-yearly-${x.id}`);
    const sk = x.d.contrasts.stop_vs_keep.yearly, hk = x.d.contrasts.half_vs_keep.yearly;
    const spec = {
      categories: sk.map((_, i) => `Year ${i + 1}`),
      series: [
        { name: "stop", label: "Stopped minus maintained", color: SCENARIO.stop.color, values: sk.map((q) => q.med), lo: sk.map((q) => q.lo), hi: sk.map((q) => q.hi) },
        { name: "half", label: "Halved minus maintained", color: SCENARIO.half.color, values: hk.map((q) => q.med), lo: hk.map((q) => q.lo), hi: hk.map((q) => q.hi) },
      ],
      y: { ...dom, format: axisNum },
      showLabel: (c, i, band) => band >= 40 || i % 2 === 0,
      leftMargin: 46,
      tooltip: (i) => tipHTML(`${x.label}, year ${i + 1}`, [
        { label: "Stopped − maintained", color: SCENARIO.stop.color, value: `${signed(sk[i].med)} (${range(sk[i])})` },
        { label: "Halved − maintained", color: SCENARIO.half.color, value: `${signed(hk[i].med)} (${range(hk[i])})` },
      ]),
    };
    register(el, () => barChart(el, spec), true);
  }
  renderTable($("#fig-yearly-table"), {
    caption: "Difference in infections in each year, paired by run: median and 95% interval",
    columns: [
      { key: "k", label: "Disease, year" },
      { key: "stop", label: "Stopped − maintained", format: (v) => signed(v) },
      { key: "stopci", label: "95% interval" },
      { key: "half", label: "Halved − maintained", format: (v) => signed(v) },
      { key: "halfci", label: "95% interval" },
    ],
    rows: D.flatMap((x) => x.d.contrasts.stop_vs_keep.yearly.map((q, i) => {
      const h = x.d.contrasts.half_vs_keep.yearly[i];
      return { k: `${x.label}, year ${i + 1}`, stop: q.med, stopci: range(q), half: h.med, halfci: range(h) };
    })),
  });
}

// ------------------------------------------------------------------ 5. immunity profile and drift
function profileParts(r) {
  const tot = r.s_unvacc + r.s_vacc + r.r_unvacc + r.r_vacc;
  const susc = Math.min(r.s_unvacc + r.s_vacc, r.eff_susc * tot);
  return { tot, susc, vacc: Math.max(0, r.s_vacc + r.s_unvacc - susc), inf: r.r_unvacc, both: r.r_vacc };
}
const PROFILE = [
  { key: "susc", label: "Susceptible", color: "--imm-susceptible" },
  { key: "vacc", label: "Protected by vaccination", color: "--imm-vaccine" },
  { key: "inf", label: "Immune after infection", color: "--imm-infection" },
  { key: "both", label: "Vaccinated and infected", color: "--imm-both" },
];
function renderProfile() {
  const { D } = state;
  for (const x of D) {
    const el = $(`#fig-profile-${x.id}`);
    const parts = x.d.profile.map(profileParts);
    const spec = {
      categories: AGE_GROUPS.slice(0, parts.length),
      series: PROFILE.map((p) => ({ name: p.key, label: p.label, color: p.color, values: parts.map((o) => o[p.key]) })),
      stacked: true,
      percent: true,
      y: { format: pctTick },
      hlines: [{ y: x.threshold, label: "1/R0" }],
      leftMargin: 40,
      showLabel: (c, i, band) => i % (band >= 30 ? 2 : 4) === 0,
      tooltip: (i) => tipHTML(`${x.label}, age ${AGE_GROUPS[i]}`, PROFILE.map((p) => ({ label: p.label, color: p.color, value: pct(parts[i][p.key] / parts[i].tot) }))),
    };
    register(el, () => barChart(el, spec), true);
  }
  renderTable($("#fig-profile-table"), {
    caption: "Immune status by age group at the start (share of the age group)",
    columns: [{ key: "k", label: "Disease, age" }, ...PROFILE.map((p) => ({ key: p.key, label: p.label, format: (v) => pct(v, 1) })), { key: "tot", label: "People", format: (v) => compact(v) }],
    rows: D.flatMap((x) => x.d.profile.map((r, i) => {
      const o = profileParts(r);
      return { k: `${x.label}, ${AGE_GROUPS[i]}`, susc: o.susc / o.tot, vacc: o.vacc / o.tot, inf: o.inf / o.tot, both: o.both / o.tot, tot: o.tot };
    })),
  });
}

const DRIFT = {
  susc: {
    title: "Effective susceptibility",
    read: "deterministic runs with no infections introduced, so the lines show only births, ageing, waning and vaccination. Effective susceptibility is the share of the population that could be infected: unvaccinated people never infected, plus the vaccinated people the vaccine does not protect. The dashed line is the outbreak threshold, 1/R0; above it, an introduction can spread. The y-axis is shared.",
  },
  vacc: {
    title: "Share of the population vaccinated",
    read: "deterministic runs with no infections introduced. The lines show the share of the population that has been vaccinated, which falls as vaccinated cohorts age and unvaccinated children are born. The y-axis is shared.",
  },
};
function renderDrift() {
  const { D } = state;
  const key = state.drift;
  $("#fig-drift-measure").textContent = DRIFT[key].title;
  $("#fig-drift-read").innerHTML = `<strong>How to read:</strong> ${DRIFT[key].read}`;
  setLegend($("#fig-drift-legend"), [
    { label: SC_LABEL.keep, color: SCENARIO.keep.color },
    { label: SC_LABEL.half, color: SCENARIO.half.color, kind: "dash" },
    { label: SC_LABEL.stop, color: SCENARIO.stop.color },
    ...(key === "susc" ? [{ label: "Threshold 1/R0", color: "--chart-threshold", kind: "dash" }] : []),
  ]);
  const xt = (i) => (28 * i) / 365;
  for (const x of D) {
    const el = $(`#fig-drift-${x.id}`);
    const N = x.d.nointro;
    const n = N.keep[key].length;
    const spec = {
      series: SC.map((s) => ({ name: s, label: SC_LABEL[s], color: SCENARIO[s].color, dash: SCENARIO[s].dash, points: N[s][key].map((v, i) => ({ x: xt(i), y: v })) })),
      x: { start: 0, end: Math.max(5, xt(n - 1)), format: yearsTick, count: 5 },
      y: { start: 0, end: 1, count: 5, format: pctTick },
      // label under the line when there is room, so it does not sit on the susceptibility lines above it
      hlines: key === "susc" ? [{ y: x.threshold, label: `1/R0 = ${pct(x.threshold, 1)}`, dy: x.threshold > 0.15 ? 14 : -6 }] : [],
      leftMargin: 46,
      tooltip: (p) => {
        const i = Math.min(n - 1, Math.max(0, Math.round((p.x * 365) / 28)));
        return tipHTML(`${x.label} · day ${28 * i}`, SC.map((s) => ({ label: SC_LABEL[s], color: SCENARIO[s].color, value: pct(N[s][key][i], 1) })));
      },
    };
    register(el, () => drawChart(el, spec));
  }
  const idx = [0, 13, 26, 39, 52, 65].filter((i) => i < D[0].d.nointro.keep[key].length);
  renderTable($("#fig-drift-table"), {
    caption: `${DRIFT[key].title} with no introduction, by scenario`,
    columns: [{ key: "t", label: "Day" }, ...D.flatMap((x) => SC.map((s) => ({ key: `${x.id}_${s}`, label: `${x.label}, ${lc(SC_LABEL[s])}`, format: (v) => pct(v, 1) })))],
    rows: idx.map((i) => {
      const r = { t: `${28 * i}` };
      D.forEach((x) => SC.forEach((s) => (r[`${x.id}_${s}`] = x.d.nointro[s][key][i])));
      return r;
    }),
  });
}

// ------------------------------------------------------------------ 6. context: coverage and reported cases
const VACCINES = [
  { key: "MCV1", label: "MCV1", color: "--cat-1" },
  { key: "MCV2", label: "MCV2", color: "--cat-1", dash: "6 4" },
  { key: "DTPCV1", label: "DTP1", color: "--chart-ink" },
  { key: "DTPCV3", label: "DTP3", color: "--chart-ink", dash: "6 4" },
];
function contextYears() {
  const { ctx } = state;
  const ys = [
    ...Object.values(ctx.coverage ?? {}).flatMap((c) => c.year),
    ...Object.values(ctx.cases ?? {}).flatMap((c) => c.year),
  ];
  return ys.length ? [Math.min(...ys), Math.max(...ys)] : [1980, 2023];
}
function renderContext() {
  const { ctx, D } = state;
  const [y0, y1] = contextYears();
  const vac = VACCINES.filter((v) => ctx.coverage?.[v.key]);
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
  register(el, () => drawChart(el, spec));
  const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
  renderTable($("#fig-coverage-table"), {
    caption: "WHO/UNICEF estimates of national immunisation coverage (%)",
    columns: [{ key: "yr", label: "Year" }, ...vac.map((v) => ({ key: v.key, label: v.label, format: (x) => (x == null ? "–" : `${x}%`) }))],
    rows: years.filter((yr) => vac.some((v) => at(v.key, yr) != null)).map((yr) => Object.fromEntries([["yr", `${yr}`], ...vac.map((v) => [v.key, at(v.key, yr)])])),
  });

  // reported cases: one small bar chart per disease, each on its own scale
  const caseAt = (id, yr) => { const c = ctx.cases?.[id]; if (!c) return undefined; const i = c.year.indexOf(yr); return i < 0 ? undefined : c.cases[i]; };
  for (const x of D) {
    const cel = $(`#fig-cases-${x.id}`);
    const vals = years.map((yr) => caseAt(x.id, yr) ?? null);
    const reported = vals.filter((v) => v != null);
    const cspec = {
      categories: years.map(String),
      series: [{ name: x.id, label: x.label, color: x.color, values: vals }],
      showLabel: (c, i, band) => +c % (band >= 9 ? 5 : 10) === 0,
      leftMargin: 46,
      note: !reported.length ? "No reports in WHO data" : reported.every((v) => v === 0) ? "No cases reported" : null,
      y: reported.some((v) => v > 0) ? { ...niceDomain(0, Math.max(...reported), 2), format: axisNum } : { lo: 0, hi: 1, ticks: [0], format: () => "0" },
      tooltip: (i) => tipHTML(`${x.label}, ${years[i]}`, [{ label: "Reported cases", color: x.color, value: vals[i] == null ? "no report" : nice(vals[i]) }]),
    };
    register(cel, () => barChart(cel, cspec), true);
  }
  renderTable($("#fig-cases-table"), {
    caption: "Cases reported to WHO per year (– means no report)",
    columns: [{ key: "yr", label: "Year" }, ...D.map((x) => ({ key: x.id, label: x.label, format: (v) => (v == null ? "–" : nice(v)) }))],
    rows: years.filter((yr) => D.some((x) => caseAt(x.id, yr) !== undefined)).map((yr) => Object.fromEntries([["yr", `${yr}`], ...D.map((x) => [x.id, caseAt(x.id, yr) ?? null])])),
  });
}

// ------------------------------------------------------------------ 7. methods footnote
function renderMethods() {
  const { data, meta, D } = state;
  const p = meta.provenance;
  const r0 = D.map((x) => `${lc(x.label)} ${x.R0}`).join(", ");
  const items = [
    `<strong>Model.</strong> PREVAIL ${esc(p.prevail_version)} (${esc(String(p.prevail_sha).slice(0, 7))}), the Jameel Institute's stochastic, age-structured transmission model, run as JavaScript compiled from its odin2 code. Starting immunity by age is reconstructed from UN population estimates (WPP), WHO/UNICEF coverage and WHO reported cases.`,
    `<strong>Scenarios.</strong> Routine immunisation maintained at pre-crisis levels, run at half that level, or stopped, for ${data.years} years from the start. Only routine immunisation differs; there are no catch-up campaigns.`,
    `<strong>Introductions and R0.</strong> ${data.introduced.map((i) => i.n).join(", ")} infections introduced on day ${data.introduced.map((i) => i.day).join(", ")} in every scenario; R0 ${r0} (the planner's defaults).`,
    `<strong>Uncertainty.</strong> ${data.runs} stochastic runs per scenario on common random numbers. Medians and 95% intervals are the 50th, 2.5th and 97.5th percentiles across runs. Differences between scenarios are taken within each run and then summarised, so they are not differences of medians. Intervals show chance variation only, not uncertainty in parameters or starting immunity.`,
    `<strong>Outbreak potential.</strong> “Yes” when the effective reproduction number (Reff) is above 1 at the start; Reff accounts for who is susceptible and who mixes with whom. Effective susceptibility is compared with the simpler threshold 1/R0.`,
    `<strong>Infections, not cases.</strong> Counts are model infections, including reinfections after immunity wanes (pertussis totals can exceed the population). No reporting rate is applied and deaths are not modelled.`,
    `<strong>More.</strong> <a href="methods.html">Methods and limitations</a>; other R0 values, introductions and campaigns in the <a href="explore.html?c=${data.iso}">scenario explorer</a>.`,
  ];
  $("#brief-methods").innerHTML = items.map((s) => `<li>${s}</li>`).join("");
  const url = `${location.origin}${location.pathname}?c=${data.iso}`;
  $("#brief-cite").innerHTML = `<strong>Suggested citation.</strong> Jameel Institute Crisis Vaccination Planner (JICVP). Country brief: ${esc(data.name)}. Jameel Institute, Imperial College London; model data ${esc(fmtDate(p.exported))}. <span class="brief-url">${esc(url)}</span>`;
}

// ------------------------------------------------------------------ load and render
function renderAll() {
  renderHeader();
  renderMessages();
  renderCards();
  renderRank();
  renderWeekly();
  renderYearly();
  renderProfile();
  renderDrift();
  renderContext();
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
    Object.assign(state, { iso, data, ctx, D: deriveBrief(state.meta, state.overview, data) });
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
    const [meta, overview] = await Promise.all([loadMeta(), loadOverview()]);
    state.meta = meta;
    state.overview = overview;
    const want = (readParams().get("c") ?? "").toUpperCase();
    const iso = meta.countries.some((c) => c.iso === want) ? want : DEFAULT;
    const sel = $("#brief-country-select");
    sel.innerHTML = countryOptions(meta, iso);
    sel.addEventListener("change", () => load(sel.value));
    $("#brief-toolbar").addEventListener("submit", (e) => e.preventDefault());
    buildPanels(meta);
    $("#fig-weekly-linear").addEventListener("change", (e) => { state.linear = e.target.checked; if (state.D) renderWeekly(); });
    $$('input[name="drift"]').forEach((r) => r.addEventListener("change", () => { state.drift = r.value; if (state.D) renderDrift(); }));
    $("#brief-print").addEventListener("click", () => { enterPrint(); window.print(); });
    $("#brief-csv").addEventListener("click", () => {
      if (!state.D) return;
      const { data, D, ctx } = state;
      const p = meta.provenance;
      downloadCSV(`jicvp-brief-${data.iso.toLowerCase()}-${p.exported ?? overview.generated}.csv`, CSV_HEADER, briefRows(data, D, ctx),
        `JICVP country brief data: ${data.name} (${data.iso}). PREVAIL ${p.prevail_version} (${String(p.prevail_sha).slice(0, 7)}), model data ${p.exported}. `
        + `${data.years} years; ${data.introduced.map((i) => i.n).join(",")} infections introduced on day ${data.introduced.map((i) => i.day).join(",")}; ${data.runs} stochastic runs per scenario on common random numbers. `
        + "Infections include reinfections and are not reported cases. median, lower_95 and upper_95 are the 50th, 2.5th and 97.5th percentiles across runs; contrasts are paired per-run differences.");
    });
    await load(iso);
  } catch (e) {
    console.error(e);
    $("#brief-status").textContent = `Could not load the country briefs: ${e.message}`;
  }
}
main();
