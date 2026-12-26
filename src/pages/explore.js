// Scenario explorer. The default national scenarios appear at once from precomputed results (same model, 200 runs);
// anything else runs PREVAIL live in Web Workers (src/pool.js, src/worker.js; WebAssembly where available) for the
// scenario and a comparison scenario on the same sampled worlds and random streams, filling in as runs complete.
// State, scenarios and the view model are in src/explore/vm.js.
import {
  $, $$, esc, initPage, loadMeta, loadWorlds, getJSON, onRedraw, readParams, writeParams, copyLink, downloadCSV, slug,
  nice, compact, int, pct, roundTo, signed, countryOptions, MINUS,
} from "../common.js";
import { drawChart, drawBars, setLegend, renderTable, tipHTML } from "../charts.js";
import { ModelPool } from "../pool.js";
import { MONTH, YEAR, worldBands, worldQuantiles, immunityR0Link, R0_RANGE } from "../summary.js";
import { ageLabels, ageLower, fiveYearGroups } from "../ages.js";
import { segmented } from "../ui.js";
import { icon } from "../icons.js";
import {
  DEFAULTS, RUNS, AT, CAMP_AGES, CMP, IMMUNITY_OPTIONS, IMMUNITY_LABEL, COV_PRESETS, POP_PRESETS, CAMP_DAYS, STARTS, startKey,
  readState, urlState, seeds, scenario, comparison, precomputedKey, r0Estimate, r0Factor, describeCov, vmFromRuns, vmFromPrecomputed,
} from "../explore/vm.js";

initPage("explore");

const EXPERIMENTAL = {
  diphtheria: "<strong>Diphtheria results are experimental.</strong> The model has no booster doses and counts every infection, including symptomless carriage in vaccinated people, so it can suggest spread where disease is not seen (for example in the United Kingdom). Read it for the effect of lost primary doses on children, and prefer the lower end of the R<sub>0</sub> range outside crowded settings.",
  pertussis: "<strong>Pertussis results are experimental.</strong> Pertussis circulates everywhere, mostly as mild repeat infections in older children and adults, so totals are large in every scenario. What routine vaccination changes is infection in young children: read the under-five figures and the difference between scenarios.",
};
const small = matchMedia("(max-width: 700px)").matches || (navigator.hardwareConcurrency || 4) <= 4;
const BASE_DEFAULTS = { ...DEFAULTS, n: small ? 16 : 32 };

let meta, pool, inputs, pre, worlds = null;
let r0est = null; // { key: "PSE_measles", med, lo, hi }: the loaded setting's fitted R0 (weighted median and middle 95%)
let state = structuredClone(BASE_DEFAULTS);
const view = { cum: false, log: false, runs: true, imm: "susc" };
let vm = null, shown = null; // the view model drawn, and the state it belongs to

const country = (s = state) => meta.countries.find((c) => c.iso === s.c);
const inPlace = (s = state) => `${["GBR", "COD"].includes(s.c) ? "the " : ""}${country(s).name}`; // "in the United Kingdom"
const disease = (s = state) => meta.diseases.find((d) => d.id === s.d);
const vaccineName = () => ({ MCV1: "measles vaccine", DTPCV1: "DTP vaccine" })[inputs?.routine?.vaccine] ?? "vaccine";

// ------------------------------------------------------------------ controls
function buildControls() {
  $("#ex-country").innerHTML = countryOptions(meta, state.c);
  $("#ex-disease").innerHTML = segmented("ex-d", meta.diseases.map((d) => [d.id, d.label]));
  $("#ex-pop-mode").innerHTML = segmented("ex-pm", [["nat", "Whole country"], ["custom", "Region, district or camp"]]);
  $("#ex-pop-presets").innerHTML = POP_PRESETS.map((n) => `<button type="button" class="btn btn-sm btn-outline-primary" data-pop="${n}" aria-pressed="false">${int(n)}</button>`).join("");
  $("#ex-years").innerHTML = segmented("ex-y", [1, 2, 3, 4, 5]);
  $("#ex-at").innerHTML = segmented("ex-at", Object.entries(AT).map(([k, v]) => [k, v[0].toUpperCase() + v.slice(1)]));
  $("#ex-camp-ages").innerHTML = segmented("ex-ca", Object.entries(CAMP_AGES).map(([k, v]) => [k, v.label]));
  $("#ex-cmp").innerHTML = segmented("ex-cmp", [["keep", "Maintained"], ["stop", "Stopped"]]);
  $("#ex-n").innerHTML = segmented("ex-n", RUNS);
  $("#ex-imm-view").innerHTML = segmented("ex-imm", [["susc", "Susceptible"], ["vacc", "Vaccinated"]], { checked: view.imm });
  $("#ex-cov-presets").innerHTML = COV_PRESETS.map((p) => `<button type="button" class="btn btn-sm btn-outline-primary" data-preset="${p.id}" aria-pressed="false">${p.label}</button>`).join("");
  $("#ex-imm-set").innerHTML = IMMUNITY_OPTIONS
    .map(([v, l]) => `<button type="button" class="btn btn-sm btn-outline-primary" data-imm="${v}" aria-pressed="false">${l}</button>`).join("");
  // what each answer does, in one line: they all work through the same control, which keeps a third of the fitted runs
  $("#ex-imm-help").textContent = "We cannot be sure how immune people are today. This keeps the third of our model runs where the disease spreads most, or least, easily.";
  // the two one-click starting points, set through the explorer's own routine and campaign controls
  $("#ex-start").innerHTML = Object.entries(STARTS)
    .map(([k, v]) => `<button type="button" class="btn btn-sm btn-outline-primary" data-start="${k}" aria-pressed="false">${v.label}</button>`).join("");
  $("#ex-start").addEventListener("click", (e) => { const b = e.target.closest("[data-start]"); if (b) set(STARTS[b.dataset.start].set(state.y)); });

  // a new setting or disease has its own estimate and range, so an R0 chosen for another one does not carry over
  $("#ex-country").addEventListener("change", (e) => set({ c: e.target.value, r0: null }));
  $("#ex-disease").addEventListener("change", (e) => set({ d: e.target.value, r0: null }));
  // R0 is kept to the precision it is shown at; the same value as the estimate is the estimate (factor exactly 1)
  $("#ex-r0").addEventListener("input", (e) => { const v = r0Text(+e.target.value); set({ r0: r0est && v === r0Text(r0est.med) ? null : v }, { rebuild: false }); });
  $("#ex-r0-reset").addEventListener("click", () => set({ r0: null }));
  $("#ex-pop-mode").addEventListener("change", (e) => set(e.target.value === "nat" ? { pop: null, gap: 0 } : { pop: 100000 }));
  $("#ex-pop").addEventListener("change", (e) => { const v = Math.round(+e.target.value); if (v >= 1000 && v <= 2e8) set({ pop: v }); else e.target.value = state.pop; });
  $("#ex-pop-presets").addEventListener("click", (e) => { const b = e.target.closest("[data-pop]"); if (b) set({ pop: +b.dataset.pop }); });
  $("#ex-gap").addEventListener("input", (e) => set({ gap: +e.target.value }, { rebuild: false }));
  $("#ex-imm-set").addEventListener("click", (e) => { const b = e.target.closest("[data-imm]"); if (b) set({ imm: b.dataset.imm === "" ? null : b.dataset.imm }); });
  $("#ex-on").addEventListener("change", (e) => set({ on: e.target.checked ? 1 : 0 }));
  $("#ex-years").addEventListener("change", (e) => {
    const y = +e.target.value;
    set({ y, cov: Array.from({ length: y }, (_, i) => state.cov[Math.min(i, state.cov.length - 1)]) });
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
    state = structuredClone(BASE_DEFAULTS);
    syncControls();
    changed();
    $("#ex-status").textContent = "Reset to the default scenario.";
  });
  $("#ex-cum").addEventListener("change", (e) => { view.cum = e.target.checked; if (vm) drawInc(); });
  $("#ex-log").addEventListener("change", (e) => { view.log = e.target.checked; if (vm) drawInc(); });
  $("#ex-runs").addEventListener("change", (e) => { view.runs = e.target.checked; if (vm) drawInc(); });
  $("#ex-imm-view").addEventListener("change", (e) => { view.imm = e.target.value; if (vm) drawImm(); });
  $("#ex-copy").addEventListener("click", () => copyLink($("#ex-status")));
  $("#ex-csv").addEventListener("click", csv);
  $("#ex-print").addEventListener("click", () => { enterPrint(); setTimeout(() => window.print(), 50); });
  $("#ex-summary").addEventListener("click", (e) => {
    if (!e.target.closest("[data-edit]")) return;
    $("#ex-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    $("#ex-country").focus({ preventScroll: true });
  });
}

// R0 as shown and kept: whole numbers from 10, one decimal below
const r0Text = (v) => roundTo(v, v >= 10 ? 0 : 1);
// the R0 slider and its words, once the setting's fitted runs are loaded (r0est is theirs)
function syncR0(moving = false) {
  if (!r0est || r0est.key !== `${state.c}_${state.d}`) return;
  const [lo, hi] = R0_RANGE[state.d], slider = $("#ex-r0"), chosen = state.r0 ?? r0est.med;
  if (!moving) { slider.min = lo; slider.max = hi; slider.value = chosen; }
  $("#ex-r0-out").textContent = state.r0 == null ? `${r0Text(r0est.med)} · our estimate` : `${r0Text(state.r0)}`;
  slider.setAttribute("aria-valuetext", state.r0 == null ? `${r0Text(r0est.med)}, our estimate` : `${r0Text(state.r0)}`);
  const f = r0Factor(state, r0est.med), x = f < 10 ? f.toFixed(1) : roundTo(f);
  $("#ex-r0-help").innerHTML = `Our estimate for ${esc(inPlace())}: ${r0Text(r0est.med)} (the middle 95% of its fitted runs span ${r0Text(r0est.lo)} to ${r0Text(r0est.hi)}). The slider runs from ${lo} to ${hi}, the range we considered plausible before fitting, widened where this setting's own fitted runs needed it.` +
    (state.r0 == null ? "" : ` Every fitted run's own R<sub>0</sub> is multiplied by ${x} from now on. Immunity today stays as fitted.`);
  $("#ex-r0-reset").hidden = state.r0 == null;
}
const covText = (v) => (v === 0 ? "0% · stopped" : v === 100 ? "100% · as now" : `${v}%`);
function covAbs(v) {
  const c = inputs?.routine?.coverage?.[0];
  return c == null ? "" : ` (first dose reaches ${roundTo(100 * Math.min(0.99, (v / 100) * c))}% of children)`;
}
function syncCovYears(rebuild = true) {
  const box = $("#ex-cov-years");
  if (rebuild || box.children.length !== state.y) {
    box.innerHTML = state.cov.map((v, i) => `<div class="field-container ex-year-field">
      <div class="field-label"><label class="form-label" for="ex-cov-${i}">Year ${i + 1}</label><output class="field-value" for="ex-cov-${i}" id="ex-cov-${i}-out">${covText(v)}</output></div>
      <input type="range" class="form-range" id="ex-cov-${i}" data-year="${i}" min="0" max="200" step="10" value="${v}" aria-valuetext="${covText(v)} of the latest reported coverage${covAbs(v)}">
    </div>`).join("");
  } else {
    state.cov.forEach((v, i) => {
      $(`#ex-cov-${i}-out`).textContent = covText(v);
      $(`#ex-cov-${i}`).setAttribute("aria-valuetext", `${covText(v)} of the latest reported coverage${covAbs(v)}`);
    });
  }
  $$("#ex-cov-presets [data-preset]").forEach((b) => {
    b.setAttribute("aria-pressed", String(COV_PRESETS.find((x) => x.id === b.dataset.preset).f(state.y).join() === state.cov.join()));
  });
}
function syncControls() {
  const check = (sel, v) => $$(`${sel} input`).forEach((i) => (i.checked = i.value === String(v)));
  $("#ex-country").value = state.c;
  check("#ex-disease", state.d);
  check("#ex-pop-mode", state.pop ? "custom" : "nat");
  $("#ex-pop-custom").hidden = !state.pop;
  if (state.pop) $("#ex-pop").value = state.pop;
  $$("#ex-pop-presets [data-pop]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.pop === state.pop)));
  $("#ex-gap").value = state.gap;
  $("#ex-gap-out").textContent = state.gap ? `${state.gap}% of vaccinated children` : "none";
  $$("#ex-start [data-start]").forEach((b) => b.setAttribute("aria-pressed", String(startKey(state) === b.dataset.start)));
  $$("#ex-imm-set [data-imm]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.imm === "" ? state.imm == null : b.dataset.imm === state.imm)));
  $("#ex-on").checked = !!state.on;
  check("#ex-years", state.y);
  check("#ex-at", state.at);
  check("#ex-cmp", state.cmp);
  check("#ex-n", state.n);
  $("#ex-intro").value = state.intro;
  $("#ex-intro-out").textContent = state.intro;
  syncR0();
  $("#ex-camp-on").checked = !!state.camp;
  $("#ex-camp").hidden = !state.camp;
  if (state.camp) {
    $("#ex-camp-month").max = String(state.y * 12 - 1);
    $("#ex-camp-month").value = state.camp.month;
    $("#ex-camp-month-out").textContent = state.camp.month === 0 ? "at once" : `${state.camp.month}`;
    $("#ex-camp-cov").value = state.camp.cov;
    $("#ex-camp-cov-out").textContent = `${state.camp.cov}%`;
    check("#ex-camp-ages", state.camp.ages);
  }
  const note = $("#ex-disease-note");
  note.hidden = !EXPERIMENTAL[state.d];
  note.textContent = EXPERIMENTAL[state.d] ? "Experimental: see the note above the results." : "";
  syncCovYears();
}
function syncInputsText() {
  const q = worldQuantiles(inputs.worlds, (w) => w.R0);
  r0est = { key: `${inputs.iso}_${inputs.disease}`, med: r0Estimate(inputs), lo: q.lo, hi: q.hi };
  syncR0();
  const r = inputs.routine;
  $("#ex-cov-help").innerHTML = `Each year's routine vaccination as a share of the latest reported coverage (${esc(r.vaccine)} ${roundTo(100 * r.coverage[0])}% in ${r.year}): 0% stopped, 100% maintained, more than 100% catching up.`;
  syncCovYears(false);
}

let debounce = null;
function set(patch, { rebuild = true } = {}) {
  state = { ...state, ...patch };
  if (state.camp && state.camp.month > state.y * 12 - 1) state.camp = { ...state.camp, month: state.y * 12 - 1 };
  if (rebuild) syncControls();
  else {
    $("#ex-intro-out").textContent = state.intro;
    syncR0(true);
    $("#ex-gap-out").textContent = state.gap ? `${state.gap}% of vaccinated children` : "none";
    if (state.camp) {
      $("#ex-camp-month-out").textContent = state.camp.month === 0 ? "at once" : `${state.camp.month}`;
      $("#ex-camp-cov-out").textContent = `${state.camp.cov}%`;
    }
    syncCovYears(false);
  }
  changed();
}
function changed() {
  writeParams(...urlState(state, BASE_DEFAULTS));
  renderSummary();
  clearTimeout(debounce);
  debounce = setTimeout(compute, 160);
}

// how the current scenario draws its starting immunity, in words (the summary bar and the printed brief)
function startingImmunity(s = state) {
  const w = worlds?.settings?.[`${s.c}_${s.d}`];
  const band = s.imm === "more" ? "the third of them in which the disease spreads least easily today"
    : s.imm === "less" ? "the third of them in which the disease spreads most easily today" : "all of them";
  const n = s.imm ? w?.bands?.[s.imm]?.n : w?.n_worlds;
  return `${w ? `${w.n_worlds} fitted runs, drawing from ${band}` : "the fitted runs"}${n && s.imm ? ` (${n} of them)` : ""}`;
}

// ------------------------------------------------------------------ summary bar and brief header
function summaryItems(s = state) {
  const camp = s.camp ? `campaign for ${CAMP_AGES[s.camp.ages].label.toLowerCase()}, ${s.camp.cov}%, month ${s.camp.month}` : "no campaign";
  return [
    ["cilGlobeAlt", s.pop ? `${int(s.pop)} people in ${country(s).name}${s.gap ? `, immunity gap ${s.gap}%` : ""}` : country(s).name],
    ["cilBug", `${disease(s).label}${s.imm ? ` · spreads ${IMMUNITY_LABEL[s.imm].toLowerCase()}` : ""}${s.r0 != null ? ` · R₀ ${r0Text(s.r0)} from now on` : ""}`],
    ["cilCalendar", `${s.y} year${s.y > 1 ? "s" : ""}`],
    ["cilMedicalCross", describeCov(s.cov).replace(" of its latest coverage", "")],
    ["cilShieldAlt", camp],
    ["cilUserPlus", s.intro ? `${s.intro} introduced ${AT[s.at]}` : "no introductions"],
    ["cilBalanceScale", `compared with routine immunisation ${s.cmp === "keep" ? "maintained" : "stopped"}`],
  ];
}
function renderSummary() {
  $("#ex-summary").innerHTML = `<div class="col-auto no-print"><div class="card-header h-100 align-content-center"><button type="button" class="btn btn-secondary parameters-button btn-scenario-header" data-edit>Change ${icon("cilPencil", "ms-2")}</button></div></div>` +
    `<div class="card-body py-2 d-flex align-items-center"><p class="card-text d-flex gap-3 row-gap-1 flex-wrap">${summaryItems().map(([k, t]) => `<span class="d-flex align-items-center">${icon(k, "text-muted flex-shrink-0")}<span class="ms-1">${esc(t)}</span></span>`).join("")}</p></div>`;
}
function renderBrief(s) {
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const r = inputs.routine;
  const rows = [
    ["Setting", s.pop ? `A population of ${int(s.pop)} with ${country(s).name}'s age structure and immunity${s.gap ? `, and ${s.gap}% of vaccinated children under 15 counted as missed` : ""}` : `${country(s).name}, national`],
    ["Disease", `${disease(s).label}; starting immunity: ${startingImmunity(s)}`],
    ["Scenario", `${describeCov(s.cov)} (${r.vaccine} ${roundTo(100 * r.coverage[0])}% in ${r.year})${s.camp ? `; catch-up campaign for ${CAMP_AGES[s.camp.ages].label.toLowerCase()} reaching ${s.camp.cov}% from month ${s.camp.month}` : ""}`],
    ["Spread from now on", s.r0 == null ? "the fitted runs' own R0 (our estimate)" : `R0 ${r0Text(s.r0)}: every fitted run's own R0 multiplied by ${(s.r0 / r0est.med).toFixed(2)}, so that the setting's estimate of ${r0Text(r0est.med)} becomes ${r0Text(s.r0)}; immunity today as fitted`],
    ["Introductions", s.intro ? `${s.intro} infections introduced ${AT[s.at]}${s.on ? ", on top of infection circulating today" : ""}` : "none"],
    ["Compared with", CMP[s.cmp].toLowerCase()],
    ["Model", `PREVAIL ${meta.provenance.prevail_version}, ${vm.n} runs per scenario${vm.source === "precomputed" ? " (precomputed)" : ""}, ${s.y} year${s.y > 1 ? "s" : ""}`],
  ];
  $("#ex-brief-head").innerHTML = `<p class="kicker">JICVP scenario brief · prototype, for planning not prediction</p>
    <h1>${esc(disease(s).label)} in ${esc(s.pop ? `a population of ${int(s.pop)}, ${country(s).name}` : inPlace(s))}</h1>
    <dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
  $("#ex-brief-foot").innerHTML = `<p>Generated ${today} by the Jameel Institute Crisis Vaccination Planner (prototype). Ranges are the middle 95% of model runs. ${esc(location.href)}</p>`;
}

// ------------------------------------------------------------------ compute
let token = 0, partialTimer = null;
async function compute() {
  const my = ++token;
  const s = structuredClone(state);
  const status = $("#ex-status"), bar = $("#ex-progress");
  [inputs, pre] = await Promise.all([getJSON(`data/inputs/${s.c}_${s.d}.json`), getJSON(`data/precomputed/${s.c}.json`)]);
  if (my !== token) return;
  syncInputsText();
  const f = r0Factor(s, r0est.med); // how much the R0 slider scales every fitted run's R0 (1: not moved)
  const key = precomputedKey(s, pre);
  if (key) {
    pool?.channels.forEach((p) => p.cancel?.());
    clearTimeout(partialTimer); partialTimer = null;
    bar.hidden = true;
    render(s, vmFromPrecomputed(s, pre.diseases[s.d], key, s.cmp, pre.years, pre.runs));
    status.textContent = `Shown at once from ${pre.runs} precomputed runs of each scenario. Change the population, a campaign, the years or any assumption and the model runs live in your browser.`;
    done(s, 0);
    return;
  }
  pool ??= new ModelPool();
  const t0 = performance.now();
  const parts = { scn: null, cmp: null }, n = s.n, got = { scn: 0, cmp: 0 };
  const busy = setTimeout(() => { bar.hidden = false; }, 150);
  $$(".ex-results .card").forEach((el) => el.setAttribute("aria-busy", "true"));
  status.innerHTML = `<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Running PREVAIL for ${esc(disease(s).label.toLowerCase())} in ${esc(inPlace(s))}…`;
  const progress = () => {
    bar.firstElementChild.style.width = `${((100 * (got.scn + got.cmp)) / (2 * n)).toFixed(1)}%`;
    if (my === token && !partialTimer && got.scn >= 4 && got.cmp >= 4 && got.scn + got.cmp < 2 * n) {
      partialTimer = setTimeout(() => {
        partialTimer = null;
        if (my !== token) return;
        const v = vmFromRuns(s, parts.scn, parts.cmp, false, worldBands(inputs.worlds), ageLower(inputs.age_breaks), f);
        if (v && v.n >= 4) { render(s, v); status.innerHTML = `<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> ${got.scn + got.cmp} of ${2 * n} runs done; updating as they finish…`; }
      }, 350);
    }
  };
  const args = { iso: s.c, disease: s.d, n, seed: 1 };
  const pS = pool.request("scn", { ...args, sc: scenario(s, f) }, (d, _, runs) => { got.scn = d; parts.scn = runs; progress(); });
  const pC = pool.request("cmp", { ...args, sc: comparison(s, f) }, (d, _, runs) => { got.cmp = d; parts.cmp = runs; progress(); });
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
  render(s, vmFromRuns(s, rS, rC, true, worldBands(inputs.worlds), ageLower(inputs.age_breaks), f));
  status.textContent = `Computed live in your browser: ${2 * n} runs of PREVAIL (${n} per scenario, ${pool.n} worker${pool.n > 1 ? "s" : ""}${pool.engine === "wasm" ? ", WebAssembly" : ""}) in ${secs < 0.05 ? "under 0.1" : secs.toFixed(1)} s.`;
  done(s, secs);
}
function done(s, seconds) {
  $$(".ex-results [aria-busy]").forEach((el) => el.removeAttribute("aria-busy"));
  window.__explore = { done: location.search, state: s, seconds, source: vm.source, n: vm.n };
}

// ------------------------------------------------------------------ render
const RED = "--sc-disruption", INK = "--sc-baseline", TEAL = "--sc-campaign", PURPLE = "--sc-custom";
function colours(s = shown) {
  const cmp = s.cmp === "keep" ? INK : RED;
  const allZero = s.cov.every((c) => c === 0), all100 = s.cov.every((c) => c === 100);
  let scn = PURPLE, dash = "6 4";
  if (s.camp) { scn = TEAL; dash = undefined; } else if (allZero && cmp !== RED) { scn = RED; dash = undefined; } else if (all100 && cmp !== INK) { scn = INK; dash = undefined; }
  return { cmp, scn, dash };
}
const scnLabel = (s = shown) => (s.camp ? "This scenario (with campaign)" : s.cov.every((c) => c === 0) ? "Routine immunisation stopped" : s.cov.every((c) => c === 100) ? "Routine immunisation maintained" : "This scenario");
const cmpLabel = (s = shown) => CMP[s.cmp];
const cmpIf = (s = shown) => (s.cmp === "keep" ? "if routine immunisation is maintained" : "if routine immunisation stops");

function render(s, v) {
  if (!v) return;
  vm = v;
  shown = s;
  $$(".ex-results .chart").forEach((el) => el.classList.toggle("is-stale", !v.final));
  const ex = $("#ex-experimental");
  ex.hidden = !EXPERIMENTAL[s.d];
  ex.innerHTML = EXPERIMENTAL[s.d] ?? "";
  renderHeadline();
  renderBrief(s);
  drawOut(); renderSusceptible(); drawInc(); drawReff(); drawImm(); drawAge(); drawYear(); renderSens();
}

const range = (q, f = compact) => `${f(q.lo)} to ${f(q.hi)}`;
// a share of runs as a count of the runs it is out of ("183 of 200"), so it is never read as an interval
const ofN = (p, n) => { const k = Math.round(p * n); return p > 0 && k === 0 ? `fewer than 1 of ${n}` : p < 1 && k === n ? `all but a few of ${n}` : k === n ? `all ${n}` : `${k} of ${n}`; };
function when(days) {
  const m = days / MONTH;
  return m < 18 ? `${Math.max(1, Math.round(m))} month${Math.round(m) === 1 ? "" : "s"}` : `${(m / 12).toFixed(1)} years`;
}
function renderHeadline() {
  const s = shown, v = vm, y = s.y;
  const pS = v.scn.pOut.at(-1), pC = v.cmp.pOut.at(-1);
  // when nearly every run has a large outbreak in both scenarios the chance of one says nothing: lead with the
  // difference between them instead
  const endemic = pS >= 0.9 && pC >= 0.9;
  const place = s.pop ? `a population of ${int(s.pop)} in ${inPlace(s)}` : inPlace(s);
  const dis = disease(s).label.toLowerCase();
  const d = v.diff.total, same = Math.abs(d.lo) < 0.5 && Math.abs(d.hi) < 0.5;
  const diffTxt = same ? "the same as" : d.lo > 0 ? `<strong>${compact(d.med)} more</strong> (${range(d)}) than` : d.hi < 0 ? `<strong>${compact(-d.med)} fewer</strong> (${compact(-d.hi)} to ${compact(-d.lo)}) than` : `between ${compact(Math.abs(d.lo))} fewer and ${compact(d.hi)} more than`;
  const withTxt = `${esc(describeCov(s.cov))}${s.camp ? " and a catch-up campaign" : ""}`;
  const half = (p) => { const m = p.findIndex((q) => q >= 0.5); return m < 0 ? null : m; };
  let html;
  if (endemic) {
    const why = inputs?.circulating?.now
      ? `${esc(disease(s).label)} is circulating in this picture of ${esc(place)}, so large outbreaks happen in nearly every model run whatever is done to routine immunisation.`
      : v.now.pReffAbove1 >= 0.5
        ? `In this picture of ${esc(place)} the reproduction number is already above 1 in most model runs, so introductions are enough for a large ${esc(dis)} outbreak whatever is done to routine immunisation.`
        : `A large ${esc(dis)} outbreak happens in ${esc(place)} within ${y} year${y > 1 ? "s" : ""} in nearly every model run in both scenarios.`;
    const hS = half(v.scn.pOut), hC = half(v.cmp.pOut);
    const timing = hS != null && hC != null && hS !== hC ? ` Half of runs have had one by month ${hS}, against month ${hC} ${cmpIf(s)}.` : "";
    html = `${why}${timing} With ${withTxt}, the model has ${range(v.scn.total)} infections (the range that holds 95% of runs) over ${y} year${y > 1 ? "s" : ""}, ${diffTxt} ${cmpIf(s)}. Among children under five: <strong>${range(v.scn.under5)}</strong>, against ${range(v.cmp.under5)}.`;
  } else {
    const first = v.scn.first;
    html = `With ${withTxt}, a large ${esc(dis)} outbreak in ${esc(place)} happens within ${y} year${y > 1 ? "s" : ""} in <strong>${ofN(pS, v.n)}</strong> model runs, against ${ofN(pC, v.n)} ${cmpIf(s)}.` +
      (first.share > 0.05 && first.med != null ? ` Where it happens, it has typically arrived after <strong>${when(first.med)}</strong> (between ${when(first.lo)} and ${when(first.hi)}).` : "") +
      ` Over the period the model has ${range(v.scn.total)} infections (the range that holds 95% of runs), ${diffTxt} ${cmpIf(s)}.`;
  }
  $("#ex-headline").innerHTML = html + (v.final ? "" : ` <span class="text-body-secondary">(${v.n} runs so far)</span>`);
  const cls = (x) => (x > 0 ? "delta-worse" : x < 0 ? "delta-better" : "");
  const arrow = (x) => (x > 0 ? "▲" : x < 0 ? "▼" : "");
  // the difference of the two shares as shown, so the tile never says 98% against 2% is +97 points
  const pp = roundTo(100 * pS) - roundTo(100 * pC);
  const now = v.now.reff;
  const tiles = [
    endemic
      ? { hero: true, label: `Infections over ${y} year${y > 1 ? "s" : ""}`, value: compact(v.scn.total.med), unit: "middle run", ci: `Range ${range(v.scn.total)}`, sub: `${nice(v.scn.per100k.med)} per 100,000 people` }
      : { hero: true, label: `Chance of a large outbreak within ${y} year${y > 1 ? "s" : ""}`, value: pct(pS), ci: `${pct(pC)} ${cmpIf(s)}`, delta: pp === 0 ? "" : `${arrow(pp)} ${pp > 0 ? "+" : MINUS}${Math.abs(pp)} percentage points`, dcls: cls(pp) },
    { label: "Difference in infections", value: same ? "0" : signed(d.med), ci: `Range ${signed(d.lo)} to ${signed(d.hi)}`, sub: `compared with ${cmpLabel(s).toLowerCase()}`, delta: same ? "" : d.pAbove >= 0.975 ? "▲ more in nearly every run" : d.pBelow >= 0.975 ? "▼ fewer in nearly every run" : `more in ${pct(d.pAbove)} of runs`, dcls: d.pAbove >= 0.975 ? "delta-worse" : d.pBelow >= 0.975 ? "delta-better" : "" },
    { label: "Infections in children under five", value: compact(v.scn.under5.med), unit: "middle run", ci: `Range ${range(v.scn.under5)}`, sub: `${range(v.cmp.under5)} ${cmpIf(s)}` },
    { label: "Reproduction number today", value: nice(now.med, 2), ci: `Range ${nice(now.lo, 2)} to ${nice(now.hi, 2)}`, sub: (v.now.pReffAbove1 > 0 ? `above 1 in ${pct(v.now.pReffAbove1)} of runs: an outbreak can already grow` : "below 1 in every run: introductions fade out for now") + (v.r0Factor !== 1 ? `; at the R₀ you chose, ${nice(v.r0Factor, 2)} times the fitted value` : "") },
  ];
  $("#ex-tiles").innerHTML = tiles.map((t) => `<div class="tile${t.hero ? " kpi-hero" : ""}"><dt>${esc(t.label)}</dt><dd class="tile-value">${esc(t.value)}${t.unit ? `<span class="unit">${esc(t.unit)}</span>` : ""}</dd><dd class="tile-ci">${esc(t.ci)}</dd>${t.delta ? `<dd class="tile-delta ${t.dcls}">${esc(t.delta)}</dd>` : ""}${t.sub ? `<dd class="tile-sub">${esc(t.sub)}</dd>` : ""}</div>`).join("");
  $("#ex-defs").innerHTML = `A <em>large outbreak</em> means more than 1 in 100 people infected within 12 months${v.population ? ` (${compact(0.01 * v.population, 2)} people here)` : ""}. A <em>model run</em> is one simulated future; ranges hold the middle 95% of ${v.n} of them. Each starts from a <em>fitted run</em>: one version of this setting's past matched to blood-sample surveys. The runs differ in R<sub>0</sub>, how many people one case would infect if nobody were immune${v.r0Factor !== 1 ? " (each fitted run's own, all scaled by the R<sub>0</sub> you chose)" : ""}, in how immune people are today, in where the setting is in its epidemic cycle, and by chance. <em>R today</em>, in the last tile, is how many people one case infects given today's immunity. They are not forecasts.`;
}

const wkX = (w) => ((w + 0.5) * 7) / MONTH;
const snapX = (k) => (k * 28) / MONTH;
function xAxis(s) {
  return { label: "Months from the start", start: 0, end: s.y * 12, count: Math.min(2 * s.y, 10), format: (v) => (Math.abs(v - Math.round(v)) > 1e-6 ? "" : `${Math.round(v)}`) };
}
function annotations(s) {
  const spans = [], vlines = [];
  if (s.camp) spans.push({ from: s.camp.month, to: s.camp.month + CAMP_DAYS / MONTH, color: "--chart-band-campaign", label: "Campaign" });
  return { spans, vlines };
}

function drawOut() {
  const s = shown, v = vm, col = colours(), root = $("#fig-out");
  const pts = (p) => p.map((q, m) => ({ x: m, y: 100 * q }));
  setLegend(root.querySelector(".legend"), [{ label: cmpLabel(), color: col.cmp }, { label: scnLabel(), color: col.scn, kind: col.dash ? "dash" : "line" }]);
  drawChart(root.querySelector(".chart"), {
    series: [{ name: "cmp", label: s.cmp === "keep" ? "Maintained" : "Stopped", color: col.cmp, points: pts(v.cmp.pOut), width: 2 }, { name: "scn", label: "This scenario", color: col.scn, points: pts(v.scn.pOut), width: 2.5, dash: col.dash }],
    ...annotations(s),
    x: xAxis(s), y: { label: "Share of model runs", start: 0, end: 100, format: (x) => `${Math.round(x)}%`, count: 5 },
    tooltip: ({ x, y, metadata }) => tipHTML(`By month ${Math.round(x)}`, [{ label: metadata?.label ?? "", color: metadata?.color ?? "--text-muted", value: `${Math.round(y)}% of runs` }]),
  });
  const half = (p) => { const m = p.findIndex((q) => q >= 0.5); return m < 0 ? null : m; };
  const hS = half(v.scn.pOut), hC = half(v.cmp.pOut);
  $("#fig-out-caption").textContent = (hS == null ? `Fewer than half of runs have a large outbreak within ${s.y} year${s.y > 1 ? "s" : ""} in this scenario` : `In this scenario half of runs have had a large outbreak by month ${hS}`) +
    (hC == null ? `; fewer than half ever do ${cmpIf(s)}.` : hC === hS ? `, the same as ${cmpIf(s)}.` : `; ${cmpIf(s)}, by month ${hC}.`);
  renderTable(root.querySelector(".table-slot"), {
    caption: "Share of model runs that have had more than 1% of people infected within 12 months, by each month",
    columns: [{ key: "m", label: "Month" }, { key: "c", label: cmpLabel() }, { key: "s", label: scnLabel() }],
    rows: v.scn.pOut.map((q, m) => ({ m, c: pct(v.cmp.pOut[m]), s: pct(q) })).filter((_, m) => m % 3 === 0),
  });
}

const cumulate = (a) => { let t = 0; return Array.from(a, (x) => (t += x)); };
function drawInc() {
  const s = shown, v = vm, col = colours(), root = $("#fig-inc");
  const key = view.cum ? "cum" : "inc";
  const band = (side) => {
    if (!view.cum) return side.inc;
    // cumulative bands need the runs; precomputed results only carry weekly bands, so accumulate the medians there
    return side.cum ?? { lo: cumulate(side.inc.lo), q1: cumulate(side.inc.q1 ?? side.inc.med), med: cumulate(side.inc.med), q3: cumulate(side.inc.q3 ?? side.inc.med), hi: cumulate(side.inc.hi) };
  };
  const S = band(v.scn), C = band(v.cmp);
  const line = (Q) => Q.med.map((y, w) => ({ x: wkX(w), y }));
  const area = (Q, lo, hi) => Q.med.map((_, w) => ({ x: wkX(w), lo: Q[lo][w], hi: Q[hi][w] }));
  const series = [];
  if (view.runs) {
    for (const [side, c] of [[v.cmp, col.cmp], [v.scn, col.scn]]) {
      side.sample.slice(0, 8).forEach((r, i) => series.push({ name: `run${i}`, color: c, width: 1, opacity: 0.32, points: Array.from(view.cum ? cumulate(r) : r, (y, w) => ({ x: wkX(w), y })) }));
    }
  }
  series.push({ name: "cmp", label: s.cmp === "keep" ? "Maintained" : "Stopped", color: col.cmp, points: line(C), width: 2 });
  series.push({ name: "scn", label: "This scenario", color: col.scn, points: line(S), width: 2.5, dash: col.dash });
  setLegend($("#fig-inc-legend"), [
    { label: `${cmpLabel()} (middle run)`, color: col.cmp }, { label: `${scnLabel()} (middle run)`, color: col.scn, kind: col.dash ? "dash" : "line" },
    { label: "Half of runs / 95% of runs", color: col.scn, kind: "band" },
    ...(view.runs ? [{ label: "Single runs", color: "--text-muted" }] : []),
    ...(s.camp ? [{ label: "Campaign", color: "--sc-campaign", kind: "band" }] : []),
  ]);
  const ymax = Math.max(1, ...S.hi, ...C.hi, ...(view.runs ? [v.scn, v.cmp].flatMap((x) => x.sample.slice(0, 8).map((r) => (view.cum ? r.reduce((a, b) => a + b, 0) : Math.max(...r)))) : []));
  drawChart(root.querySelector(".chart"), {
    series,
    bands: [
      { color: col.cmp, points: area(C, "lo", "hi"), opacity: 0.08 }, { color: col.cmp, points: area(C, "q1", "q3"), opacity: 0.12 },
      { color: col.scn, points: area(S, "lo", "hi"), opacity: 0.1 }, { color: col.scn, points: area(S, "q1", "q3"), opacity: 0.16 },
    ],
    ...annotations(s),
    x: xAxis(s),
    y: { label: view.cum ? "Cumulative infections" : "Infections per week", start: view.log ? 1 : 0, end: view.log ? ymax * 1.5 : ymax * 1.05, format: (x) => compact(x, 2), count: 5 },
    log: view.log, directLabels: true,
    tooltip: ({ x, y, metadata }) => (metadata?.label ? tipHTML(`Month ${x.toFixed(1)}`, [{ label: `${metadata.label}, middle run`, color: metadata.color, value: int(y) }]) : ""),
  });
  $("#fig-inc-title").textContent = view.cum ? "Cumulative infections" : "New infections per week";
  $("#fig-inc-caption").textContent = `${v.final ? "" : "Updating: "}${view.cum ? "Cumulative" : "Weekly new"} infections across ${v.n} runs of each scenario.`;
  $("#fig-inc-read").innerHTML = `<strong>How to read this chart:</strong> the thick line is the middle run for each week, the darker band holds half of runs and the paler band 95%. ${view.runs ? "Thin lines are single runs, each one possible future: no real epidemic follows the middle line, and the timing of the peak differs from run to run." : "Switch on single runs to see individual possible futures."}`;
  renderTable(root.querySelector(".table-slot"), {
    caption: `${view.cum ? "Cumulative" : "Weekly"} infections: middle run and 95% range across runs`,
    columns: [{ key: "w", label: "Week" }, { key: "m", label: "Month" }, { key: "c", label: `${cmpLabel()} (median)`, format: int }, { key: "clo", label: "lower", format: int }, { key: "chi", label: "upper", format: int },
      { key: "s", label: `${scnLabel()} (median)`, format: int }, { key: "slo", label: "lower", format: int }, { key: "shi", label: "upper", format: int }],
    rows: S.med.map((y, w) => ({ w: w + 1, m: wkX(w).toFixed(1), c: C.med[w], clo: C.lo[w], chi: C.hi[w], s: y, slo: S.lo[w], shi: S.hi[w] })),
  });
}

function twoLines(root, key, { scale = 1, fmt, hlines = [], yRange, label }) {
  const s = shown, v = vm, col = colours();
  const pts = (Q) => Q.med.map((y, k) => ({ x: snapX(k), y: scale * y }));
  const area = (Q) => Q.med.map((_, k) => ({ x: snapX(k), lo: scale * Q.lo[k], hi: scale * Q.hi[k] }));
  setLegend(root.querySelector(".legend"), [{ label: cmpLabel(), color: col.cmp }, { label: scnLabel(), color: col.scn, kind: col.dash ? "dash" : "line" }, { label: "95% of runs", color: col.scn, kind: "band" }]);
  const S = v.scn[key], C = v.cmp[key];
  const [lo, hi] = yRange([...S.lo, ...S.hi, ...C.lo, ...C.hi].map((x) => scale * x));
  drawChart(root.querySelector(".chart"), {
    series: [{ name: "cmp", label: "cmp", color: col.cmp, points: pts(C) }, { name: "scn", label: "scn", color: col.scn, points: pts(S), dash: col.dash, width: 2.5 }],
    bands: [{ color: col.cmp, points: area(C), opacity: 0.1 }, { color: col.scn, points: area(S), opacity: 0.14 }],
    hlines, ...annotations(s),
    x: xAxis(s), y: { start: lo, end: hi, format: fmt, count: 4 },
    tooltip: ({ x, y }) => tipHTML(`Month ${x.toFixed(1)}`, [{ label, color: "--text-muted", value: fmt(y) }]),
  });
  return { S, C };
}
function drawReff() {
  const root = $("#fig-reff");
  const { S, C } = twoLines(root, "reff", { fmt: (x) => nice(x, 1), hlines: [{ y: 1, label: "R = 1" }], yRange: (a) => [0, Math.max(1.3, ...a) * 1.08], label: "Reproduction number (middle run)" });
  $("#fig-reff-caption").textContent = "Above 1, each infection leads to more than one other and an outbreak can grow. It rises as children are born and go unvaccinated, and falls when an outbreak leaves people immune.";
  renderTable(root.querySelector(".table-slot"), {
    caption: "Effective reproduction number: middle run (95% range), every 12 weeks",
    columns: [{ key: "m", label: "Month" }, { key: "c", label: cmpLabel() }, { key: "s", label: scnLabel() }],
    rows: S.med.map((y, k) => ({ m: snapX(k).toFixed(0), c: `${nice(C.med[k], 2)} (${nice(C.lo[k], 2)}–${nice(C.hi[k], 2)})`, s: `${nice(y, 2)} (${nice(S.lo[k], 2)}–${nice(S.hi[k], 2)})` })).filter((_, k) => k % 3 === 0),
  });
}
function drawImm() {
  const root = $("#fig-imm"), k = view.imm;
  const pad = (a) => [Math.max(0, Math.floor(Math.min(...a) / 5) * 5 - 5), Math.min(100, Math.ceil(Math.max(...a) / 5) * 5 + 5)];
  const { S, C } = twoLines(root, k, { scale: 100, fmt: (x) => `${Math.round(x)}%`, yRange: pad, label: k === "vacc" ? "Vaccinated (middle run)" : "Can be infected (middle run)" });
  $("#fig-imm-title").textContent = k === "vacc" ? "Share of people vaccinated" : "Share of people susceptible";
  $("#fig-imm-caption").textContent = k === "vacc"
    ? "People who have had at least one dose. It falls as unvaccinated children are born. The axis does not start at zero."
    : "People who can still be infected, counting partial vaccine protection. It builds while vaccination is disrupted and drops when an outbreak passes through. The axis does not start at zero.";
  renderTable(root.querySelector(".table-slot"), {
    caption: `${k === "vacc" ? "Vaccinated share" : "Share who can be infected, counting vaccinated people by the protection they lack"}: middle run (95% range), every 12 weeks`,
    columns: [{ key: "m", label: "Month" }, { key: "c", label: cmpLabel() }, { key: "s", label: scnLabel() }],
    rows: S.med.map((y, i) => ({ m: snapX(i).toFixed(0), c: `${pct(C.med[i], 1)} (${pct(C.lo[i], 1)}–${pct(C.hi[i], 1)})`, s: `${pct(y, 1)} (${pct(S.lo[i], 1)}–${pct(S.hi[i], 1)})` })).filter((_, i) => i % 3 === 0),
  });
}

function bars(root, cats, get, xLabel) {
  const v = vm, col = colours();
  setLegend(root.querySelector(".legend"), [{ label: cmpLabel(), color: col.cmp, kind: "box" }, { label: scnLabel(), color: col.scn, kind: "box" }]);
  const S = get(v.scn), C = get(v.cmp);
  drawBars(root.querySelector(".chart"), {
    categories: cats,
    series: [
      { name: "cmp", color: col.cmp, values: C.map((q) => q.med), lo: C.map((q) => q.lo), hi: C.map((q) => q.hi) },
      { name: "scn", color: col.scn, values: S.map((q) => q.med), lo: S.map((q) => q.lo), hi: S.map((q) => q.hi) },
    ],
    y: { format: (x) => compact(x, 2) }, x: xLabel ? { label: xLabel } : undefined, leftMargin: 52,
    tooltip: (c, i) => tipHTML(c, [{ label: cmpLabel(), color: col.cmp, value: `${compact(C[i].med)} (${range(C[i])})` }, { label: scnLabel(), color: col.scn, value: `${compact(S[i].med)} (${range(S[i])})` }]),
  });
  return { S, C };
}
function drawAge() {
  const root = $("#fig-age");
  // counts by age: five-year groups, with the single years under five added into 0–4
  const groups = fiveYearGroups(vm.ages).labels;
  const { S, C } = bars(root, groups, (x) => x.byAge5, "Age group (years)");
  $("#fig-age-caption").textContent = "Infections over the whole period by five-year age group: bars are the middle run, whiskers hold 95% of runs. Lost vaccination shows up first in the youngest children.";
  renderTable(root.querySelector(".table-slot"), {
    caption: "Infections by age group: middle run (95% range)",
    columns: [{ key: "a", label: "Ages" }, { key: "c", label: cmpLabel() }, { key: "s", label: scnLabel() }],
    rows: groups.map((a, i) => ({ a, c: `${int(C[i].med)} (${int(C[i].lo)}–${int(C[i].hi)})`, s: `${int(S[i].med)} (${int(S[i].lo)}–${int(S[i].hi)})` })),
  });
}
function drawYear() {
  const root = $("#fig-year"), v = vm;
  const cats = v.scn.byYear.map((_, y) => `Year ${y + 1}`);
  const { S, C } = bars(root, cats, (x) => x.byYear);
  const dy = v.diff.byYear;
  const peak = dy.reduce((b, q, y) => (Math.abs(q.med) > Math.abs(dy[b].med) ? y : b), 0);
  $("#fig-year-caption").textContent = dy.length > 1 && Math.abs(dy[peak].med) >= 1
    ? `The scenarios differ most in year ${peak + 1} (${signed(dy[peak].med)} infections; range ${signed(dy[peak].lo)} to ${signed(dy[peak].hi)}). Bars are the middle run for each year, so they need not add up to the middle total.`
    : "Infections in each year: bars are the middle run, whiskers hold 95% of runs.";
  renderTable(root.querySelector(".table-slot"), {
    caption: "Infections by year: middle run (95% range), and the difference within runs",
    columns: [{ key: "y", label: "Year" }, { key: "c", label: cmpLabel() }, { key: "s", label: scnLabel() }, { key: "d", label: "Difference" }],
    rows: cats.map((_, y) => ({ y: y + 1, c: `${int(C[y].med)} (${int(C[y].lo)}–${int(C[y].hi)})`, s: `${int(S[y].med)} (${int(S[y].lo)}–${int(S[y].hi)})`, d: `${signed(dy[y].med, int)} (${signed(dy[y].lo, int)} to ${signed(dy[y].hi, int)})` })),
  });
}
// who can be infected today: the model's starting picture for the setting and disease (the average of the fitted runs,
// from the precomputed profile the page already loads), in broad age groups; the range is the page's own, for all ages
const SUSC_GROUPS = [["Under 5", 0, 5], ["5 to 14", 5, 15], ["15 and over", 15, Infinity]];
function renderSusceptible() {
  const s = shown, D = pre?.diseases?.[s.d], P = D?.now?.profile, card = $("#ex-susc-card");
  card.hidden = !P;
  if (!P) return;
  const lower = ageLower(D.ages);
  // a custom population has the country's age structure, so its counts are the country's scaled to its size
  const scale = s.pop ? s.pop / D.population : 1;
  const sum = (lo, hi) => P.reduce((a, r, i) => (lower[i] >= lo && lower[i] < hi ? { n: a.n + r.population, k: a.k + r.population * r.eff_susc } : a), { n: 0, k: 0 });
  const rows = SUSC_GROUPS.map(([label, lo, hi]) => ({ label, ...sum(lo, hi) }));
  const all = sum(0, Infinity), q = D.now.susc;
  const people = (k) => compact(k * scale, 2);
  $("#ex-susc-intro").textContent = `Today, before any campaign or change to routine vaccination, about ${people(all.k)} of the ${compact(all.n * scale, 2)} people in ${s.pop ? "this population" : inPlace(s)} can be infected with ${disease(s).label.toLowerCase()}: they have no protection from vaccination or past infection, or only partial protection.`;
  $("#ex-susc").innerHTML = `<table class="mx-table"><thead><tr><th scope="col">Age group</th><th scope="col" class="num">People</th><th scope="col" class="num">Share of group</th></tr></thead><tbody>`
    + rows.map((r) => `<tr><th scope="row">${r.label}</th><td class="num">${people(r.k)}</td><td class="num">${pct(r.n ? r.k / r.n : 0, 1)}</td></tr>`).join("")
    + `<tr class="is-all"><th scope="row">All ages</th><td class="num">${people(all.k)}<br><span class="small text-body-secondary">${people(q.lo * all.n)} to ${people(q.hi * all.n)}</span></td><td class="num">${pct(all.k / all.n, 1)}<br><span class="small text-body-secondary">${pct(q.lo, 1)} to ${pct(q.hi, 1)}</span></td></tr></tbody></table>`;
  $("#ex-susc-note").textContent = `This is the average of the fitted runs for ${s.pop ? "the country" : "this setting"}, whichever answer you give about how easily the disease spreads; the range under all ages holds 95% of the fitted runs. A person only partly protected counts as the share they lack. Babies under one are counted before the protection they get from their mothers.${s.gap ? " It does not include the local immunity gap you set." : ""}`;
}
function renderSens() {
  const v = vm, s = shown, card = $("#ex-sens-card");
  card.hidden = !v.sens?.length;
  if (card.hidden) return;
  $("#ex-sens-intro").textContent = `Each run starts from one fitted run: its own transmissibility and its own starting immunity. The table splits the ${v.n} runs by each and shows the lowest and the highest third of the fitted runs (the middle third is left out), so you can see which the result is sensitive to. The groups are defined by the fitted runs' own R₀ and R today${v.r0Factor !== 1 ? `, as fitted, before the R₀ you chose multiplies every run's R₀ by ${nice(v.r0Factor, 2)}` : ""}.${immunityR0Link(v.sens)} Infections are the middle run in each group.`;
  $("#ex-sens").innerHTML = `<table class="mx-table"><thead><tr><th scope="col">Runs in which</th><th scope="col" class="num">Runs</th><th scope="col" class="num">Large outbreak</th><th scope="col" class="num">Infections, this scenario</th><th scope="col" class="num">Infections, ${esc(cmpLabel(s).charAt(0).toLowerCase() + cmpLabel(s).slice(1))}</th><th scope="col" class="num">Difference in infections</th></tr></thead><tbody>` +
    v.sens.map((g) => `<tr><th scope="row">${esc(g.label)}</th><td class="num">${g.n}</td><td class="num">${g.pOut == null ? "–" : pct(g.pOut)}</td><td class="num">${compact(g.scn)}</td><td class="num">${compact(g.cmp)}</td><td class="num">${signed(g.diff)}</td></tr>`).join("") + "</tbody></table>";
}

// ------------------------------------------------------------------ export
function csv() {
  if (!vm) return;
  const s = shown, v = vm, rows = [];
  for (const [name, Q] of [[cmpLabel(s), v.cmp], [scnLabel(s), v.scn]]) {
    Q.inc.med.forEach((y, w) => rows.push(["weekly_infections", name, w + 1, y, Q.inc.lo[w], Q.inc.hi[w]]));
    Q.pOut.forEach((p, m) => rows.push(["share_of_runs_with_large_outbreak_by_month", name, m, p, "", ""]));
    Q.reff.med.forEach((y, k) => rows.push(["effective_R_every_4_weeks", name, k, y, Q.reff.lo[k], Q.reff.hi[k]]));
    Q.susc.med.forEach((y, k) => rows.push(["effective_susceptibility_every_4_weeks", name, k, y, Q.susc.lo[k], Q.susc.hi[k]]));
    Q.vacc.med.forEach((y, k) => rows.push(["vaccinated_share_every_4_weeks", name, k, y, Q.vacc.lo[k], Q.vacc.hi[k]]));
    rows.push(["total_infections", name, "", Q.total.med, Q.total.lo, Q.total.hi]);
    Q.byYear.forEach((q, y) => rows.push(["infections_in_year", name, y + 1, q.med, q.lo, q.hi]));
    // by the model's own age groups: single years under five, then five-year groups
    const labels = ageLabels(v.ages);
    Q.byAge.forEach((q, a) => rows.push([`infections_age_${labels[a].replace("–", "_to_").replace("+", "_and_over")}`, name, "", q.med, q.lo, q.hi]));
  }
  rows.push(["difference_total_infections", "scenario minus comparison, within runs", "", v.diff.total.med, v.diff.total.lo, v.diff.total.hi]);
  rows.push(["difference_under5_infections", "scenario minus comparison, within runs", "", v.diff.under5.med, v.diff.under5.lo, v.diff.under5.hi]);
  const comment = `JICVP scenario explorer (prototype; planning scenarios, not forecasts). ${summaryItems(s).map((x) => x[1]).join("; ")}. ${v.n} runs per scenario${v.source === "precomputed" ? " (precomputed)" : ""}; ranges are the 2.5% and 97.5% points across runs; PREVAIL ${meta.provenance.prevail_version}; ${location.href}`;
  downloadCSV(`jicvp-${slug(country(s).name)}-${s.d}-${s.y}y.csv`, ["measure", "scenario", "week_month_or_step", "median", "lower_95", "upper_95"], rows, comment);
}

// print: light colours, and the page laid out at the printed width (html.ex-printing, see explore.css) before the
// charts are redrawn, so they fit the paper
let savedTheme, printing = false;
const redrawAll = () => { if (vm) { drawOut(); drawInc(); drawReff(); drawImm(); drawAge(); drawYear(); } };
function enterPrint() {
  if (printing) return;
  printing = true;
  const root = document.documentElement;
  savedTheme = root.dataset.theme;
  root.dataset.theme = "light";
  root.setAttribute("data-coreui-theme", "light");
  root.classList.add("ex-printing");
  redrawAll();
}
function exitPrint() {
  if (!printing) return;
  printing = false;
  const root = document.documentElement;
  root.classList.remove("ex-printing");
  if (savedTheme) { root.dataset.theme = savedTheme; root.setAttribute("data-coreui-theme", savedTheme); } else delete root.dataset.theme;
  redrawAll();
}
addEventListener("beforeprint", enterPrint);
addEventListener("afterprint", exitPrint);
window.__printView = (on) => (on ? enterPrint() : exitPrint()); // for tests

// ------------------------------------------------------------------ start
async function init() {
  [meta, worlds] = await Promise.all([loadMeta(), loadWorlds().catch(() => null)]);
  state = readState(readParams(), meta, BASE_DEFAULTS);
  buildControls();
  syncControls();
  renderSummary();
  onRedraw(() => { if (!printing) redrawAll(); });
  await compute();
}
init().catch((e) => {
  console.error(e);
  $("#ex-status").textContent = "Sorry, the explorer could not start. Try reloading the page.";
});
