// Scenario explorer: PREVAIL runs live in Web Workers (src/pool.js, src/worker.js) for the user's scenario and a
// comparison scenario on the same random streams; results fill in as runs complete.
import {
  $, $$, esc, initPage, loadMeta, getJSON, onRedraw, readParams, writeParams, copyLink, downloadCSV, slug,
  nice, compact, int, pct, signed, AGE_GROUPS, countryOptions, MINUS,
} from "../common.js";
import { drawChart, drawBars, setLegend, renderTable, tipHTML } from "../charts.js";
import { ModelPool } from "../pool.js";
import { summariseRuns, quantiles, startPopulation, YEAR, MONTH } from "../summary.js";

initPage("explore");

const COV_PRESETS = [
  { id: "stopped", label: "Stopped", f: (n) => Array(n).fill(0) },
  { id: "halved", label: "Halved", f: (n) => Array(n).fill(50) },
  { id: "maintained", label: "Maintained", f: (n) => Array(n).fill(100) },
  { id: "recovery", label: "Gradual recovery", f: (n) => Array.from({ length: n }, (_, y) => Math.min(100, 50 * y)) },
  { id: "catchup", label: "Catch-up after a year", f: (n) => Array.from({ length: n }, (_, y) => (y === 0 ? 0 : y === 1 ? 150 : 100)) },
];
const AT = { start: "At the start", yearly: "Every year", y2: "After a year" };
const CAMP_AGES = { u5: { label: "Under 5", ages: [0] }, u15: { label: "Under 15", ages: [0, 1, 2] }, all: { label: "Everyone", ages: Array.from({ length: 17 }, (_, i) => i) } };
const CMP = { keep: "Pre-crisis vaccination maintained", stop: "Routine immunisation stopped" };
const RUNS = [16, 24, 48, 96];
const CAMP_DAYS = 30;

let meta, pool, inputs, population;
const DEFAULTS = { c: "PSE", d: "measles", r0: null, y: 5, cov: [0, 0, 0, 0, 0], intro: 10, at: "start", camp: null, cmp: "keep", n: 24 };
let state = structuredClone(DEFAULTS);
const view = { cum: false, log: false, imm: "vacc" };
let last = null; // last rendered {scn, cmp, summaries}

// ------------------------------------------------------------------ state <-> URL
function readState() {
  const p = readParams();
  const s = structuredClone(DEFAULTS);
  const isos = meta.countries.map((c) => c.iso);
  if (isos.includes(p.get("c"))) s.c = p.get("c");
  const dis = meta.diseases.find((d) => d.id === p.get("d"));
  if (dis) s.d = dis.id;
  const D = meta.diseases.find((d) => d.id === s.d);
  s.r0 = D.R0.includes(+p.get("r0")) ? +p.get("r0") : D.R0_default;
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
    s.camp = { month: Math.min(48, Math.max(0, Math.round(+camp[0] || 0))), cov: Math.min(95, Math.max(10, Math.round((+camp[1] || 80) / 5) * 5)), ages: camp[2] };
  }
  if (CMP[p.get("cmp")]) s.cmp = p.get("cmp");
  if (RUNS.includes(+p.get("n"))) s.n = +p.get("n");
  return s;
}
function writeState() {
  const D = meta.diseases.find((d) => d.id === state.d);
  writeParams({
    c: state.c, d: state.d, r0: state.r0, y: state.y, cov: state.cov, intro: state.intro, at: state.at,
    camp: state.camp ? `${state.camp.month}:${state.camp.cov}:${state.camp.ages}` : null, cmp: state.cmp, n: state.n,
  }, { ...DEFAULTS, r0: D.R0_default, cov: Array(state.y).fill(0) });
}

// ------------------------------------------------------------------ scenario objects
function seeds(s) {
  if (s.intro <= 0) return [];
  if (s.at === "yearly") return Array.from({ length: s.y }, (_, y) => ({ day: y * YEAR, n: s.intro }));
  if (s.at === "y2") return s.y > 1 ? [{ day: YEAR, n: s.intro }] : [];
  return [{ day: 0, n: s.intro }];
}
function scenario(s) {
  return {
    R0: s.r0, days: s.y * YEAR, coverage: s.cov.map((c) => c / 100), seeds: seeds(s),
    campaign: s.camp && s.camp.month * MONTH < s.y * YEAR
      ? { day: Math.round(s.camp.month * MONTH), duration: CAMP_DAYS, coverage: s.camp.cov / 100, ages: CAMP_AGES[s.camp.ages].ages }
      : null,
  };
}
function comparison(s) {
  return { R0: s.r0, days: s.y * YEAR, coverage: Array(s.y).fill(s.cmp === "keep" ? 1 : 0), seeds: seeds(s), campaign: null };
}
function describeCov(cov) {
  const u = [...new Set(cov)];
  if (u.length === 1) return u[0] === 0 ? "routine immunisation stopped" : u[0] === 100 ? "routine immunisation maintained" : `routine immunisation at ${u[0]}% of pre-crisis`;
  return `routine immunisation ${cov.map((c) => `${c}%`).join(" → ")}`;
}
function colours() {
  const cmpColor = state.cmp === "keep" ? "--sc-baseline" : "--sc-disruption";
  const allZero = state.cov.every((c) => c === 0);
  let scnColor = "--sc-custom", dash = "6 4";
  if (state.camp) { scnColor = "--sc-campaign"; dash = undefined; } else if (allZero && state.cmp !== "stop") { scnColor = "--sc-disruption"; dash = undefined; }
  return { cmpColor, scnColor, dash, cmpRibbon: `${cmpColor}-ribbon`, scnRibbon: `${scnColor}-ribbon` };
}
const scnLabel = () => `This scenario${state.camp ? " (with campaign)" : ""}`;
const cmpLabel = () => CMP[state.cmp];

// ------------------------------------------------------------------ controls
function buildControls() {
  $("#ex-country").innerHTML = countryOptions(meta, state.c);
  $("#ex-disease").innerHTML = meta.diseases.map((d) => `<label><input type="radio" name="ex-d" value="${d.id}">${esc(d.label)}</label>`).join("");
  $("#ex-years").innerHTML = [1, 2, 3, 4, 5].map((y) => `<label><input type="radio" name="ex-y" value="${y}">${y}</label>`).join("");
  $("#ex-at").innerHTML = Object.entries(AT).map(([k, v]) => `<label><input type="radio" name="ex-at" value="${k}">${v}</label>`).join("");
  $("#ex-camp-ages").innerHTML = Object.entries(CAMP_AGES).map(([k, v]) => `<label><input type="radio" name="ex-ca" value="${k}">${v.label}</label>`).join("");
  $("#ex-cmp").innerHTML = Object.entries(CMP).map(([k, v]) => `<label><input type="radio" name="ex-cmp" value="${k}">${k === "keep" ? "Pre-crisis maintained" : "RI stopped"}</label>`).join("");
  $("#ex-n").innerHTML = RUNS.map((n) => `<label><input type="radio" name="ex-n" value="${n}">${n}</label>`).join("");
  $("#ex-imm-view").innerHTML = `<label><input type="radio" name="ex-imm" value="vacc" checked>Vaccinated</label><label><input type="radio" name="ex-imm" value="susc">Susceptible</label>`;
  $("#ex-cov-presets").innerHTML = COV_PRESETS.map((p) => `<button type="button" class="chip" data-preset="${p.id}" aria-pressed="false">${p.label}</button>`).join("");

  $("#ex-country").addEventListener("change", (e) => set({ c: e.target.value }));
  $("#ex-disease").addEventListener("change", (e) => {
    const D = meta.diseases.find((d) => d.id === e.target.value);
    set({ d: D.id, r0: D.R0_default });
  });
  $("#ex-r0").addEventListener("click", (e) => { const b = e.target.closest("[data-r0]"); if (b) set({ r0: +b.dataset.r0 }); });
  $("#ex-years").addEventListener("change", (e) => {
    const y = +e.target.value;
    const cov = Array.from({ length: y }, (_, i) => state.cov[Math.min(i, state.cov.length - 1)]);
    set({ y, cov });
  });
  $("#ex-cov-presets").addEventListener("click", (e) => {
    const b = e.target.closest("[data-preset]");
    if (b) set({ cov: COV_PRESETS.find((p) => p.id === b.dataset.preset).f(state.y) });
  });
  $("#ex-cov-years").addEventListener("input", (e) => {
    const i = +e.target.dataset.year;
    if (Number.isNaN(i)) return;
    const cov = state.cov.slice();
    cov[i] = +e.target.value;
    set({ cov }, { rebuild: false });
  });
  $("#ex-intro").addEventListener("input", (e) => set({ intro: +e.target.value }, { rebuild: false }));
  $("#ex-at").addEventListener("change", (e) => set({ at: e.target.value }));
  $("#ex-camp-on").addEventListener("change", (e) => set({ camp: e.target.checked ? { month: 3, cov: 80, ages: "u15" } : null }));
  $("#ex-camp-month").addEventListener("input", (e) => set({ camp: { ...state.camp, month: +e.target.value } }, { rebuild: false }));
  $("#ex-camp-cov").addEventListener("input", (e) => set({ camp: { ...state.camp, cov: +e.target.value } }, { rebuild: false }));
  $("#ex-camp-ages").addEventListener("change", (e) => set({ camp: { ...state.camp, ages: e.target.value } }));
  $("#ex-cmp").addEventListener("change", (e) => set({ cmp: e.target.value }));
  $("#ex-n").addEventListener("change", (e) => set({ n: +e.target.value }));
  $("#ex-reset").addEventListener("click", () => {
    state = structuredClone(DEFAULTS);
    state.r0 = meta.diseases.find((d) => d.id === state.d).R0_default;
    syncControls();
    changed();
    $("#ex-status").textContent = "Reset to the default scenario.";
  });
  $("#ex-cum").addEventListener("change", (e) => { view.cum = e.target.checked; if (last) drawInc(); });
  $("#ex-log").addEventListener("change", (e) => { view.log = e.target.checked; if (last) drawInc(); });
  $("#ex-imm-view").addEventListener("change", (e) => { view.imm = e.target.value; if (last) drawImm(); });
  $("#ex-copy").addEventListener("click", () => copyLink($("#ex-status")));
  $("#ex-csv").addEventListener("click", csv);
  $("#ex-code").addEventListener("click", showCode);
  $("#ex-code-close").addEventListener("click", () => $("#ex-code-dialog").close());
  $("#ex-code-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#ex-code-text").textContent); $("#ex-code-copy").textContent = "Copied"; } catch { /* */ }
  });
  $("#ex-summary").addEventListener("click", (e) => {
    if (!e.target.closest("[data-edit]")) return;
    $("#ex-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    $("#ex-country").focus({ preventScroll: true });
  });
}

function syncControls() {
  const D = meta.diseases.find((d) => d.id === state.d);
  $("#ex-country").value = state.c;
  $$("#ex-disease input").forEach((i) => (i.checked = i.value === state.d));
  $("#ex-r0").innerHTML = D.R0.map((r) => `<button type="button" class="chip" data-r0="${r}" aria-pressed="${r === state.r0}">${r}${r === D.R0_default ? '<span class="def"> default</span>' : ""}</button>`).join("");
  $$("#ex-years input").forEach((i) => (i.checked = +i.value === state.y));
  $$("#ex-at input").forEach((i) => (i.checked = i.value === state.at));
  $$("#ex-cmp input").forEach((i) => (i.checked = i.value === state.cmp));
  $$("#ex-n input").forEach((i) => (i.checked = +i.value === state.n));
  $("#ex-intro").value = state.intro;
  $("#ex-intro-out").textContent = state.intro;
  $("#ex-camp-on").checked = !!state.camp;
  $("#ex-camp").hidden = !state.camp;
  if (state.camp) {
    $("#ex-camp-month").max = String(state.y * 12 - 1);
    $("#ex-camp-month").value = state.camp.month;
    $("#ex-camp-month-out").textContent = state.camp.month === 0 ? "at once" : `${state.camp.month}`;
    $("#ex-camp-cov").value = state.camp.cov;
    $("#ex-camp-cov-out").textContent = `${state.camp.cov}%`;
    $$("#ex-camp-ages input").forEach((i) => (i.checked = i.value === state.camp.ages));
  }
  syncCovYears();
}
function covText(v) { return v === 0 ? "0% · stopped" : v === 100 ? "100% · as before" : `${v}%`; }
function syncCovYears(rebuild = true) {
  const box = $("#ex-cov-years");
  if (rebuild || box.children.length !== state.y) {
    box.innerHTML = state.cov.map((v, i) => `<div class="field ex-year-field">
      <div class="field-head"><label for="ex-cov-${i}">Year ${i + 1}</label><output for="ex-cov-${i}" id="ex-cov-${i}-out">${covText(v)}</output></div>
      <input type="range" id="ex-cov-${i}" data-year="${i}" min="0" max="200" step="10" value="${v}" aria-valuetext="${covText(v)} of pre-crisis routine vaccination">
    </div>`).join("");
  } else {
    state.cov.forEach((v, i) => {
      $(`#ex-cov-${i}-out`).textContent = covText(v);
      $(`#ex-cov-${i}`).setAttribute("aria-valuetext", `${covText(v)} of pre-crisis routine vaccination`);
    });
  }
  $$("#ex-cov-presets .chip").forEach((b) => {
    const p = COV_PRESETS.find((x) => x.id === b.dataset.preset).f(state.y);
    b.setAttribute("aria-pressed", String(p.join() === state.cov.join()));
  });
}

let debounce = null;
function set(patch, { rebuild = true } = {}) {
  state = { ...state, ...patch };
  if (state.camp && state.camp.month > state.y * 12 - 1) state.camp = { ...state.camp, month: state.y * 12 - 1 };
  if (rebuild) syncControls();
  else {
    $("#ex-intro-out").textContent = state.intro;
    if (state.camp) {
      $("#ex-camp-month-out").textContent = state.camp.month === 0 ? "at once" : `${state.camp.month}`;
      $("#ex-camp-cov-out").textContent = `${state.camp.cov}%`;
    }
    syncCovYears(false);
  }
  changed();
}
function changed() {
  writeState();
  renderSummary();
  clearTimeout(debounce);
  debounce = setTimeout(compute, 180);
}

// ------------------------------------------------------------------ summary bar
function renderSummary() {
  const c = meta.countries.find((x) => x.iso === state.c), D = meta.diseases.find((d) => d.id === state.d);
  const camp = state.camp ? `${CAMP_AGES[state.camp.ages].label.toLowerCase()} campaign, ${state.camp.cov}%, month ${state.camp.month}` : "no campaign";
  const items = [
    ["globe", esc(c.name)], ["virus", `${esc(D.label)} · R₀ ${state.r0}`], ["cal", `${state.y} year${state.y > 1 ? "s" : ""}`],
    ["syringe", esc(describeCov(state.cov).replace("routine immunisation", "RI"))],
    ["person", state.intro ? `${state.intro} introduced ${AT[state.at].toLowerCase()}` : "no introductions"],
    ["shield", esc(camp)], ["scale", `vs ${esc(CMP[state.cmp].toLowerCase())}`],
  ];
  $("#ex-summary").innerHTML = `<button type="button" class="ex-edit" data-edit>✎ Change</button>` +
    items.map(([, t]) => `<span class="ex-chip-sum">${t}</span>`).join("");
}

// ------------------------------------------------------------------ compute
let token = 0, partialTimer = null;
async function compute() {
  const my = ++token;
  const D = meta.diseases.find((d) => d.id === state.d);
  inputs = await getJSON(`data/inputs/${state.c}_${state.d}.json`);
  population = startPopulation(inputs, state.r0);
  if (my !== token) return;
  const s = structuredClone(state);
  const t0 = performance.now();
  const parts = { scn: null, cmp: null };
  const done = { scn: 0, cmp: 0 };
  const n = s.n;
  const status = $("#ex-status"), bar = $("#ex-progress");
  const busy = setTimeout(() => { bar.hidden = false; }, 150);
  document.querySelectorAll(".ex-results .chart").forEach((el) => el.closest(".card")?.setAttribute("aria-busy", "true"));
  status.innerHTML = `<span class="spinner" aria-hidden="true"></span> Running PREVAIL for ${esc(D.label.toLowerCase())} in ${esc(meta.countries.find((c) => c.iso === s.c).name)}…`;
  const progress = () => {
    const f = (done.scn + done.cmp) / (2 * n);
    bar.firstElementChild.style.width = `${(100 * f).toFixed(1)}%`;
    if (my === token && !partialTimer && done.scn >= 2 && done.cmp >= 2 && (done.scn < n || done.cmp < n)) {
      partialTimer = setTimeout(() => {
        partialTimer = null;
        if (my !== token) return;
        status.innerHTML = `<span class="spinner" aria-hidden="true"></span> ${done.scn + done.cmp} of ${2 * n} runs done; updating as runs complete…`;
        render(s, parts.scn, parts.cmp, false);
      }, 300);
    }
  };
  const args = { iso: s.c, disease: s.d, n, seed: 1 };
  const pS = pool.request("scn", { ...args, sc: scenario(s) }, (d, _, runs) => { done.scn = d; parts.scn = runs; progress(); });
  const pC = pool.request("cmp", { ...args, sc: comparison(s) }, (d, _, runs) => { done.cmp = d; parts.cmp = runs; progress(); });
  let rS, rC;
  try {
    [rS, rC] = await Promise.all([pS, pC]);
  } catch (e) {
    if (my !== token) return;
    clearTimeout(busy);
    bar.hidden = true;
    status.textContent = "Sorry, the model failed to run in this browser. Try reloading the page.";
    console.error(e);
    return;
  }
  if (my !== token || !rS || !rC) return;
  clearTimeout(busy);
  clearTimeout(partialTimer);
  partialTimer = null;
  bar.hidden = true;
  const secs = (performance.now() - t0) / 1000;
  render(s, rS, rC, true);
  status.textContent = `Computed live in your browser: ${2 * n} runs of PREVAIL (${n} per scenario, ${pool.n} worker${pool.n > 1 ? "s" : ""}) in ${secs < 0.05 ? "under 0.1" : secs.toFixed(1)} s.`;
  document.querySelectorAll(".ex-results [aria-busy]").forEach((el) => el.removeAttribute("aria-busy"));
  window.__explore = { done: location.search, state: s, seconds: secs };
}

// ------------------------------------------------------------------ render
function render(s, scnAll, cmpAll, final) {
  const idx = scnAll.map((r, i) => (r && cmpAll[i] ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 2) return;
  const scn = idx.map((i) => scnAll[i]), cmp = idx.map((i) => cmpAll[i]);
  const S = summariseRuns(scn, population), C = summariseRuns(cmp, population);
  const diff = quantiles(scn.map((r, i) => r.total - cmp[i].total));
  const diffU5 = quantiles(scn.map((r, i) => r.byAge[0] - cmp[i].byAge[0]));
  const yearsN = scn[0].byYear.length;
  const yearly = Array.from({ length: yearsN }, (_, y) => ({
    scn: quantiles(scn.map((r) => r.byYear[y])), cmp: quantiles(cmp.map((r) => r.byYear[y])),
    diff: quantiles(scn.map((r, i) => r.byYear[y] - cmp[i].byYear[y])),
  }));
  last = { s, S, C, diff, diffU5, yearly, n: idx.length, final };
  document.querySelectorAll(".ex-results .chart").forEach((el) => el.classList.toggle("is-stale", !final));
  renderHeadline();
  drawInc(); drawReff(); drawImm(); drawAge(); drawYear();
}

const dir = (v) => (v > 0 ? "more" : "fewer");
function renderHeadline() {
  const { s, S, C, diff, diffU5, n, final } = last;
  const c = meta.countries.find((x) => x.iso === s.c), D = meta.diseases.find((d) => d.id === s.d);
  const cmpTxt = s.cmp === "keep" ? "if pre-crisis vaccination had been maintained" : "if routine immunisation had stopped";
  const same = Math.abs(diff.hi) < 0.5 && Math.abs(diff.lo) < 0.5;
  const introTxt = s.intro ? `${s.intro} infection${s.intro > 1 ? "s" : ""} introduced ${AT[s.at].toLowerCase()}` : "no infections introduced";
  $("#ex-headline").innerHTML = S.total.med < 1
    ? `With ${introTxt}, PREVAIL projects no ${esc(D.label.toLowerCase())} infections in ${esc(c.name)} over ${s.y} year${s.y > 1 ? "s" : ""}: the model only produces infections once they are introduced.`
    : `Over ${s.y} year${s.y > 1 ? "s" : ""} in ${esc(c.name)}, with ${introTxt} and ${esc(describeCov(s.cov))}${s.camp ? " plus a catch-up campaign" : ""}, the model projects <strong>${compact(S.total.med)}</strong> ${esc(D.label.toLowerCase())} infections (95% interval ${compact(S.total.lo)} to ${compact(S.total.hi)})` +
      (same ? `, the same as ${cmpTxt}.` : `: <strong>${compact(Math.abs(diff.med))} ${dir(diff.med)}</strong> than ${cmpTxt} (95% interval ${signed(diff.lo)} to ${signed(diff.hi)}).`) +
      (final ? "" : ` <span class="muted">(${n} runs so far)</span>`);
  const arrow = (v) => (v > 0 ? "▲" : v < 0 ? "▼" : "");
  const cls = (v) => (v > 0 ? "delta-worse" : v < 0 ? "delta-better" : "");
  const pc = C.total.med > 0 ? (100 * diff.med) / C.total.med : null;
  const tiles = [
    { label: `Infections over ${s.y} year${s.y > 1 ? "s" : ""}`, value: compact(S.total.med), ci: `95% interval ${compact(S.total.lo)} to ${compact(S.total.hi)}`, sub: `${nice((1e5 * S.total.med) / population)} per 100,000 people`, hero: true },
    { label: `Compared with ${s.cmp === "keep" ? "maintained" : "stopped"} vaccination`, value: same ? "0" : signed(diff.med), ci: `95% interval ${signed(diff.lo)} to ${signed(diff.hi)}`, delta: same ? "No difference" : `${arrow(diff.med)} ${pc != null ? `${pc > 0 ? "+" : MINUS}${Math.abs(pc).toFixed(Math.abs(pc) < 10 ? 1 : 0)}%` : ""} infections`, dcls: cls(diff.med) },
    { label: "Infections in children under 5", value: compact(S.byAge[0].med), ci: `vs ${compact(C.byAge[0].med)} ${s.cmp === "keep" ? "if maintained" : "if stopped"}`, delta: Math.abs(diffU5.med) < 0.5 ? "" : `${arrow(diffU5.med)} ${signed(diffU5.med)} (95% interval ${signed(diffU5.lo)} to ${signed(diffU5.hi)})`, dcls: cls(diffU5.med) },
    { label: "Effective R, start → end", value: `${nice(S.reff.med[0], 1)} → ${nice(S.reff.med.at(-1), 1)}`, ci: `vs ${nice(C.reff.med.at(-1), 1)} at the end ${s.cmp === "keep" ? "if maintained" : "if stopped"}`, sub: S.first100.share > 0 ? `100 infections reached after ${int(S.first100.med)} days (median)` : "100 infections not reached" },
  ];
  $("#ex-tiles").innerHTML = tiles.map((t) => `<div class="tile${t.hero ? " kpi-hero" : ""}"><dt>${esc(t.label)}</dt><dd class="tile-value">${esc(t.value)}</dd><dd class="tile-ci">${esc(t.ci)}</dd>${t.delta ? `<dd class="tile-delta ${t.dcls}">${esc(t.delta)}</dd>` : ""}${t.sub ? `<dd class="tile-sub">${esc(t.sub)}</dd>` : ""}</div>`).join("");
}

const wkX = (w) => ((w + 0.5) * 7) / MONTH;
const snapX = (k) => (k * 7) / MONTH;
function xAxis(s) {
  const end = (s.y * YEAR) / MONTH;
  return { label: "Months from the start", start: 0, end, count: Math.min(2 * s.y, 10), format: (v) => (Math.abs(v - Math.round(v)) > 1e-6 ? "" : `${Math.round(v)}`) };
}
function annotations(s) {
  const spans = [], vlines = [];
  if (s.camp) {
    const a = (s.camp.month * MONTH) / MONTH;
    spans.push({ from: a, to: a + CAMP_DAYS / MONTH, color: "--chart-band-campaign", label: "Campaign" });
  }
  seeds(s).forEach((sd, i) => { if (sd.day > 0 || s.at !== "start") vlines.push({ x: sd.day / MONTH, label: i === 0 ? "Introductions" : "", dy: 24 }); });
  return { spans, vlines };
}

function drawInc() {
  const { s, S, C, final } = last;
  const col = colours();
  const root = $("#fig-inc");
  const key = view.cum ? "cum" : "inc";
  const mk = (Q) => Q[key].med.map((v, w) => ({ x: wkX(w), y: v }));
  const band = (Q) => Q[key].med.map((_, w) => ({ x: wkX(w), lo: Q[key].lo[w], hi: Q[key].hi[w] }));
  const series = [
    { name: "cmp", label: s.cmp === "keep" ? "Maintained" : "Stopped", color: col.cmpColor, points: mk(C), width: 2 },
    { name: "scn", label: "This scenario", color: col.scnColor, points: mk(S), width: 2.5, dash: col.dash },
  ];
  setLegend($("#fig-inc-legend"), [
    { label: cmpLabel(), color: col.cmpColor },
    { label: scnLabel(), color: col.scnColor, kind: col.dash ? "dash" : "line" },
    { label: "95% of runs", color: col.scnColor, kind: "band" },
    ...(s.camp ? [{ label: "Campaign window", color: "--sc-campaign", kind: "band" }] : []),
  ]);
  const ymax = Math.max(1, ...S[key].hi, ...C[key].hi);
  const fmt = (v) => compact(v, 2);
  drawChart(root.querySelector(".chart"), {
    series,
    bands: [{ color: col.cmpColor, points: band(C), opacity: 0.12 }, { color: col.scnColor, points: band(S), opacity: 0.16 }],
    ...annotations(s),
    x: xAxis(s),
    y: { label: view.cum ? "Cumulative infections" : "Infections per week", start: view.log ? 1 : 0, end: view.log ? ymax * 1.5 : ymax * 1.05, format: fmt, count: 5 },
    log: view.log,
    directLabels: true,
    tooltip: ({ x, y, metadata }) => tipHTML(`Month ${x.toFixed(1)}`, [{ label: metadata?.label ?? "", color: metadata?.color ?? "--text-muted", value: int(y) }]),
  });
  $("#fig-inc-caption").textContent = `${final ? "" : "Updating: "}${view.cum ? "Cumulative" : "Weekly new"} infections across ${last.n} runs of each scenario.`;
  const rows = S[key].med.map((v, w) => ({ w: w + 1, m: wkX(w).toFixed(1), c: C[key].med[w], clo: C[key].lo[w], chi: C[key].hi[w], s: v, slo: S[key].lo[w], shi: S[key].hi[w] }));
  renderTable(root.querySelector(".table-slot"), {
    caption: `${view.cum ? "Cumulative" : "Weekly"} infections: median and 95% interval across runs`,
    columns: [{ key: "w", label: "Week" }, { key: "m", label: "Month" }, { key: "c", label: `${CMP[s.cmp]} (median)`, format: int }, { key: "clo", label: "lower", format: int }, { key: "chi", label: "upper", format: int },
      { key: "s", label: "This scenario (median)", format: int }, { key: "slo", label: "lower", format: int }, { key: "shi", label: "upper", format: int }],
    rows,
  });
}

function drawReff() {
  const { s, S, C } = last;
  const col = colours();
  const root = $("#fig-reff");
  const pts = (Q) => Q.reff.med.map((v, k) => ({ x: snapX(k), y: v }));
  setLegend(root.querySelector(".legend"), [{ label: cmpLabel(), color: col.cmpColor }, { label: scnLabel(), color: col.scnColor, kind: col.dash ? "dash" : "line" }]);
  const ymax = Math.max(1.2, ...S.reff.med, ...C.reff.med);
  drawChart(root.querySelector(".chart"), {
    series: [{ name: "cmp", label: "cmp", color: col.cmpColor, points: pts(C) }, { name: "scn", label: "scn", color: col.scnColor, points: pts(S), dash: col.dash, width: 2.5 }],
    hlines: [{ y: 1, label: "R = 1: each infection replaced by one more" }],
    ...annotations(s),
    x: xAxis(s), y: { start: 0, end: ymax * 1.08, format: (v) => nice(v, 1), count: 4 },
    tooltip: ({ x, y }) => tipHTML(`Month ${x.toFixed(1)}`, [{ label: "Effective R (median)", color: "--text-muted", value: nice(y, 2) }]),
  });
  $("#fig-reff-caption").textContent = `Above 1 an outbreak can grow; it falls below 1 as infection builds immunity and climbs again as unvaccinated children are born. Median across runs.`;
  renderTable(root.querySelector(".table-slot"), {
    caption: "Effective reproduction number (median across runs), every 4 weeks",
    columns: [{ key: "m", label: "Month" }, { key: "c", label: CMP[s.cmp] }, { key: "s", label: "This scenario" }],
    rows: S.reff.med.map((v, k) => ({ m: snapX(k).toFixed(1), c: nice(C.reff.med[k], 2), s: nice(v, 2) })).filter((_, k) => k % 4 === 0),
  });
}

function drawImm() {
  const { s, S, C } = last;
  const col = colours();
  const root = $("#fig-imm");
  const k = view.imm;
  const pts = (Q) => Q[k].med.map((v, i) => ({ x: snapX(i), y: 100 * v }));
  setLegend(root.querySelector(".legend"), [{ label: cmpLabel(), color: col.cmpColor }, { label: scnLabel(), color: col.scnColor, kind: col.dash ? "dash" : "line" }]);
  const vals = [...S[k].med, ...C[k].med].map((v) => 100 * v);
  const thr = 100 / s.r0;
  const lo = Math.max(0, Math.floor(Math.min(...vals, k === "susc" ? thr : 100) / 5) * 5 - 5);
  const hi = Math.min(100, Math.ceil(Math.max(...vals, k === "susc" ? thr : 0) / 5) * 5 + 5);
  drawChart(root.querySelector(".chart"), {
    series: [{ name: "cmp", label: "cmp", color: col.cmpColor, points: pts(C) }, { name: "scn", label: "scn", color: col.scnColor, points: pts(S), dash: col.dash, width: 2.5 }],
    hlines: k === "susc" ? [{ y: thr, label: `Threshold 1/R₀ = ${nice(thr, 1)}%` }] : [],
    ...annotations(s),
    x: xAxis(s), y: { start: lo, end: hi, format: (v) => `${Math.round(v)}%`, count: 4 },
    tooltip: ({ x, y }) => tipHTML(`Month ${x.toFixed(1)}`, [{ label: k === "vacc" ? "Vaccinated share" : "Effective susceptibility", color: "--text-muted", value: `${y.toFixed(1)}%` }]),
  });
  $("#fig-imm-title").textContent = k === "vacc" ? "Share of people vaccinated" : "Effective susceptibility";
  $("#fig-imm-caption").textContent = k === "vacc"
    ? "Share of the population who have had at least one dose (median across runs). It falls as vaccinated people age out and unvaccinated children are born."
    : "Susceptible people, counting partial vaccine protection, as a share of the population. Transmission can be sustained while this is above 1/R₀. Note the axis does not start at zero.";
  renderTable(root.querySelector(".table-slot"), {
    caption: `${k === "vacc" ? "Vaccinated share" : "Effective susceptibility"} (median across runs), every 4 weeks`,
    columns: [{ key: "m", label: "Month" }, { key: "c", label: CMP[s.cmp] }, { key: "s", label: "This scenario" }],
    rows: S[k].med.map((v, i) => ({ m: snapX(i).toFixed(1), c: pct(C[k].med[i], 1), s: pct(v, 1) })).filter((_, i) => i % 4 === 0),
  });
}

function drawAge() {
  const { s, S, C } = last;
  const col = colours();
  const root = $("#fig-age");
  setLegend(root.querySelector(".legend"), [{ label: cmpLabel(), color: col.cmpColor, kind: "box" }, { label: scnLabel(), color: col.scnColor, kind: "box" }]);
  const cats = AGE_GROUPS;
  drawBars(root.querySelector(".chart"), {
    categories: cats,
    series: [
      { name: "cmp", color: col.cmpColor, values: C.byAge.map((q) => q.med), lo: C.byAge.map((q) => q.lo), hi: C.byAge.map((q) => q.hi) },
      { name: "scn", color: col.scnColor, values: S.byAge.map((q) => q.med), lo: S.byAge.map((q) => q.lo), hi: S.byAge.map((q) => q.hi) },
    ],
    y: { format: (v) => compact(v, 2) }, x: { label: "Age group (years)" }, leftMargin: 52,
    tooltip: (c, i) => tipHTML(`Ages ${c}`, [{ label: CMP[s.cmp], color: col.cmpColor, value: compact(C.byAge[i].med) }, { label: "This scenario", color: col.scnColor, value: compact(S.byAge[i].med) }]),
  });
  $("#fig-age-caption").textContent = "Infections over the whole period by age group (median; whiskers hold 95% of runs). Disruption adds infections mostly among young children born since vaccination fell.";
  renderTable(root.querySelector(".table-slot"), {
    caption: "Infections by age group: median (95% interval)",
    columns: [{ key: "a", label: "Ages" }, { key: "c", label: CMP[s.cmp] }, { key: "s", label: "This scenario" }],
    rows: cats.map((a, i) => ({ a, c: `${int(C.byAge[i].med)} (${int(C.byAge[i].lo)}–${int(C.byAge[i].hi)})`, s: `${int(S.byAge[i].med)} (${int(S.byAge[i].lo)}–${int(S.byAge[i].hi)})` })),
  });
}

function drawYear() {
  const { s, yearly } = last;
  const col = colours();
  const root = $("#fig-year");
  setLegend(root.querySelector(".legend"), [{ label: cmpLabel(), color: col.cmpColor, kind: "box" }, { label: scnLabel(), color: col.scnColor, kind: "box" }]);
  const cats = yearly.map((_, y) => `Year ${y + 1}`);
  drawBars(root.querySelector(".chart"), {
    categories: cats,
    series: [
      { name: "cmp", color: col.cmpColor, values: yearly.map((q) => q.cmp.med), lo: yearly.map((q) => q.cmp.lo), hi: yearly.map((q) => q.cmp.hi) },
      { name: "scn", color: col.scnColor, values: yearly.map((q) => q.scn.med), lo: yearly.map((q) => q.scn.lo), hi: yearly.map((q) => q.scn.hi) },
    ],
    y: { format: (v) => compact(v, 2) }, leftMargin: 52,
    tooltip: (c, i) => tipHTML(c, [{ label: CMP[s.cmp], color: col.cmpColor, value: compact(yearly[i].cmp.med) }, { label: "This scenario", color: col.scnColor, value: compact(yearly[i].scn.med) }, { label: "Difference", color: "--text-muted", value: `${signed(yearly[i].diff.med)} (${signed(yearly[i].diff.lo)} to ${signed(yearly[i].diff.hi)})` }]),
  });
  $("#fig-year-title").textContent = "Infections by year";
  const peak = yearly.reduce((b, q, y) => (Math.abs(q.diff.med) > Math.abs(yearly[b].diff.med) ? y : b), 0);
  $("#fig-year-caption").textContent = yearly.length > 1 && Math.abs(yearly[peak].diff.med) >= 1
    ? `The largest difference between the scenarios is in year ${peak + 1} (${signed(yearly[peak].diff.med)} infections, 95% interval ${signed(yearly[peak].diff.lo)} to ${signed(yearly[peak].diff.hi)}).`
    : "Infections in each year of the projection (median; whiskers hold 95% of runs).";
  renderTable(root.querySelector(".table-slot"), {
    caption: "Infections by year: median (95% interval) and paired difference",
    columns: [{ key: "y", label: "Year" }, { key: "c", label: CMP[s.cmp] }, { key: "s", label: "This scenario" }, { key: "d", label: "Difference" }],
    rows: yearly.map((q, y) => ({ y: y + 1, c: `${int(q.cmp.med)} (${int(q.cmp.lo)}–${int(q.cmp.hi)})`, s: `${int(q.scn.med)} (${int(q.scn.lo)}–${int(q.scn.hi)})`, d: `${signed(q.diff.med, int)} (${signed(q.diff.lo, int)} to ${signed(q.diff.hi, int)})` })),
  });
}

// ------------------------------------------------------------------ exports
function csv() {
  if (!last) return;
  const { s, S, C, diff, n } = last;
  const c = meta.countries.find((x) => x.iso === s.c);
  const rows = [];
  for (const [name, Q] of [[CMP[s.cmp], C], ["This scenario", S]]) {
    Q.inc.med.forEach((v, w) => rows.push(["weekly_infections", name, w + 1, v, Q.inc.lo[w], Q.inc.hi[w]]));
    Q.cum.med.forEach((v, w) => rows.push(["cumulative_infections", name, w + 1, v, Q.cum.lo[w], Q.cum.hi[w]]));
    Q.reff.med.forEach((v, k) => rows.push(["effective_R", name, k, v, Q.reff.lo[k], Q.reff.hi[k]]));
    Q.vacc.med.forEach((v, k) => rows.push(["vaccinated_share", name, k, v, Q.vacc.lo[k], Q.vacc.hi[k]]));
    rows.push(["total_infections", name, "", Q.total.med, Q.total.lo, Q.total.hi]);
    Q.byAge.forEach((q, a) => rows.push([`infections_age_${AGE_GROUPS[a].replace("–", "_")}`, name, "", q.med, q.lo, q.hi]));
  }
  rows.push(["difference_total_infections", "This scenario minus comparison (paired)", "", diff.med, diff.lo, diff.hi]);
  const comment = `JICVP scenario explorer, ${c.name}, ${s.d}, R0 ${s.r0}, ${s.y} years, ${describeCov(s.cov)}, ${s.intro} introduced (${AT[s.at]}), ` +
    `campaign ${s.camp ? `${s.camp.cov}% of ${CAMP_AGES[s.camp.ages].label} from month ${s.camp.month}` : "none"}, compared with ${CMP[s.cmp]}; ${n} runs per scenario; ` +
    `PREVAIL ${meta.provenance.prevail_version}; ${location.href}`;
  downloadCSV(`jicvp-${slug(c.name)}-${s.d}-${s.y}y.csv`, ["measure", "scenario", "week_or_step", "median", "lower_95", "upper_95"], rows, comment);
}

function showCode() {
  const s = state;
  const lines = [
    "# PREVAIL (https://github.com/jameel-institute/PREVAIL) with the JICVP inputs",
    "# (https://github.com/jameel-institute/jicvp, data/params and data/starting_susceptibility)",
    "library(PREVAIL)",
    `params <- readRDS("data/params/${s.c}_${s.d}_${s.r0}_susceptibility.rds")`,
    `start <- readRDS("data/starting_susceptibility/${s.c}_${s.d}_${s.r0}.rds")`,
    "events <- data.frame(",
    `  year = 0:${s.y - 1},`,
    `  time = 0:${s.y - 1} * 365,`,
    `  relative_coverage = c(${s.cov.map((v) => v / 100).join(", ")}),`,
    `  introduced_cases = c(${Array.from({ length: s.y }, (_, y) => seeds(s).filter((x) => Math.floor(x.day / 365) === y).reduce((a, x) => a + x.n, 0)).join(", ")}),`,
    `  R0 = ${s.r0}`,
    ")",
    "future <- prepare_future_data(params, events, start)",
    `runs <- run_model_unpack_results(future, simulation_length = ${s.y} * 365, no_runs = ${s.n})`,
  ];
  const notes = [];
  if (seeds(s).filter((x) => x.n > 0).length > 1) notes.push("PREVAIL 0.1.0's prepare_future_data() mis-times introductions in more than one year (see the methods page); this site places each year's introductions on that year's first day.");
  if (s.camp) notes.push("The reactive campaign is a JICVP site feature (an extra daily vaccination probability for the targeted ages for 30 days); prepare_future_data() has no equivalent, so add it to vaccination_coverage by hand.");
  notes.push("Random numbers differ between R and the browser, so runs match in distribution, not draw by draw.");
  $("#ex-code-text").textContent = lines.join("\n");
  $("#ex-code-note").textContent = notes.join(" ");
  $("#ex-code-copy").textContent = "Copy code";
  $("#ex-code-dialog").showModal();
}

// ------------------------------------------------------------------ start
async function init() {
  meta = await loadMeta();
  state = readState();
  pool = new ModelPool();
  buildControls();
  syncControls();
  renderSummary();
  onRedraw(() => { if (last) { drawInc(); drawReff(); drawImm(); drawAge(); drawYear(); } });
  compute();
}
init().catch((e) => {
  console.error(e);
  $("#ex-status").textContent = "Sorry, the explorer could not start. Try reloading the page.";
});
