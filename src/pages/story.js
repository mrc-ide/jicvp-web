// Landing page: the question (a grid of the settings in crisis, each with its chance of a large outbreak), then the
// story told for one setting and disease (steps beside a sticky figure, a rail naming the chapters), then the way into
// the explorer. The setting and disease live in the URL (?c=&d=) and in a bar that stays in view; changing either
// reloads the data and retells every step. Each step's figure is a declarative state from src/story/steps.js; its
// sentences come from src/story/text.js.
import { $, $$, esc, initPage, onRedraw, readParams, writeParams, pct, loadMeta } from "../common.js";
import { renderTable } from "../charts.js";
import { hideTip } from "../story/bars.js";
import { loadStory, storyState } from "../story/steps.js";
import { CRISIS_EXCLUDE, SHORT_NAME, numWord } from "../story/text.js";

initPage("story");

const DEFAULTS = { c: "PSE", d: "measles" };
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const narrowMQ = matchMedia("(max-width: 899px)");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let D = null;
let current = null;
let token = 0;
let meta = null;
const state = { ...DEFAULTS };

/** items: [{label, color: "--var", kind}]; kinds as charts.js setLegend (line, dash, band, dot, box) plus the story's
 *  own (thick, thin, ring, tick: story.css) */
function setLegend(el, items) {
  el.innerHTML = items.map((it) => {
    const kind = it.kind ?? "line";
    const style = kind === "dash" || kind === "dotline" || kind === "ring" ? `border-color:var(${it.color})` : `background:var(${it.color})`;
    return `<li><i class="key key-${kind}" style="${style}"></i>${esc(it.label)}</li>`;
  }).join("");
}

// ------------------------------------------------------------------ figure
async function showStep(step, { force = false } = {}) {
  if (!D || (step === current && !force)) return;
  const first = current == null;
  current = step;
  const my = ++token;
  $$(".st-step").forEach((el) => el.classList.toggle("is-active", el.dataset.step === step));
  $$("#story-pips button").forEach((b) => b.setAttribute("aria-current", String(b.dataset.go === step)));
  const fig = $("#story-figure");
  fig.dataset.shown = step; // not data-step: that attribute is the step cards' alone, so [data-step] finds only them
  const st = storyState(step, D);
  if (!st) return;
  hideTip();
  const animate = !force && !first && !reduced.matches;
  if (animate) {
    fig.classList.add("is-leaving");
    await sleep(200);
    if (my !== token) return;
  }
  $("#story-fig-title").textContent = st.title;
  $("#story-fig-caption").textContent = st.caption;
  $("#story-fig-read").textContent = st.read;
  setLegend($("#story-legend"), st.legend);
  $("#story-legend").hidden = !st.legend.length;
  const chart = $("#story-chart");
  chart.classList.toggle("is-static", force || reduced.matches);
  const L = layers();
  for (const [k, el] of Object.entries(L.el)) el.classList.toggle("is-on", k === st.layer);
  const target = st.layer === "duo" ? L.duo : L.el[st.layer];
  if (st.layer === "duo") {
    L.titles.forEach((t, i) => (t.textContent = st.panels?.[i] ?? ""));
    L.panels.forEach((p, i) => p.style.setProperty("--f", String(st.split?.[i] ?? 1)));
  }
  try { st.draw(target); } catch (e) {
    console.error(e);
    L.el.svg.innerHTML = `<p class="chart-error">This chart could not be drawn. The numbers are in the table with this step.</p>`;
    for (const [k, el] of Object.entries(L.el)) el.classList.toggle("is-on", k === "svg");
  }
  fig.classList.remove("is-leaving");
  if (!force) revealLines(L.el[st.layer] ?? chart);
  if (!window.__storyReady) window.__storyReady = true;
}

// The figure keeps four persistent layers of identical size (line charts, SVG bar and row charts, a two-panel layer
// for two measures on one axis, and plain HTML) and shows one. Charts are never drawn into elements that are later
// removed or resized to zero, which keeps the shared chart observers (charts.js) from redrawing into hidden elements.
let LAYERS = null;
function layers() {
  if (LAYERS) return LAYERS;
  const c = $("#story-chart");
  c.innerHTML = `<div class="st-layer" data-layer="line"></div><div class="st-layer" data-layer="svg"></div><div class="st-layer st-html" data-layer="html"></div>`
    + `<div class="st-layer st-panels" data-layer="duo"><div class="st-panel"><p class="st-panel-title"></p><div class="st-panel-chart" data-p="top"></div></div>`
    + `<div class="st-panel"><p class="st-panel-title"></p><div class="st-panel-chart" data-p="bottom"></div></div></div>`;
  const el = Object.fromEntries($$(".st-layer", c).map((e) => [e.dataset.layer, e]));
  LAYERS = { el, duo: { top: $('[data-p="top"]', c), bottom: $('[data-p="bottom"]', c) }, titles: $$(".st-panel-title", c), panels: $$(".st-panel", c) };
  // our SVG charts do not watch their size, so redraw the current step (without animation) when the figure resizes
  let w = c.clientWidth, h = c.clientHeight, t = null;
  new ResizeObserver(() => {
    if (Math.abs(c.clientWidth - w) < 2 && Math.abs(c.clientHeight - h) < 2) return;
    w = c.clientWidth; h = c.clientHeight;
    clearTimeout(t);
    t = setTimeout(() => current && showStep(current, { force: true }), 150);
  }).observe(c);
  return LAYERS;
}

// line charts draw at once; give them the same entrance as the bars: a left-to-right wipe of the plotted data
function revealLines(root) {
  if (reduced.matches) return;
  const ease = "cubic-bezier(.2,.7,.2,1)";
  root.querySelectorAll("svg").forEach((svg) => {
    if (svg.classList.contains("st-svg")) return;
    svg.querySelectorAll('path[id^="trace-"], .annot-under').forEach((g) => g.animate(
      [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: 1100, easing: ease }));
    svg.querySelectorAll(".annot").forEach((g) => g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, delay: 650, fill: "backwards" }));
  });
}

// ------------------------------------------------------------------ chapters: the rail, the step labels, the bar
const CHAPTERS = $$("#st-rail a").map((a, i) => ({ id: a.dataset.ch, name: a.textContent, n: i + 1 }));
const chapterOf = (id) => CHAPTERS.find((c) => c.id === id);
function setChapter(id) {
  const ch = chapterOf(id);
  if (!ch) return;
  $$("#st-rail a").forEach((a) => (a.dataset.ch === id ? a.setAttribute("aria-current", "step") : a.removeAttribute("aria-current")));
  $("#st-bar-chapter").textContent = `${ch.n} · ${ch.name}`;
}

function buildSteps() {
  const steps = $$(".st-step");
  const pips = $("#story-pips");
  pips.innerHTML = steps.map((s, i) => {
    const h = s.querySelector("h3")?.textContent ?? `Step ${i + 1}`;
    return `<li><button type="button" data-go="${s.dataset.step}" aria-label="Step ${i + 1} of ${steps.length}: ${esc(h)}" title="${esc(h)}"><span>${i + 1}</span></button></li>`;
  }).join("");
  pips.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-go]");
    if (!b) return;
    goTo($(`.st-step[data-step="${b.dataset.go}"]`));
    showStep(b.dataset.go);
  });
  steps.forEach((s) => {
    const ch = chapterOf(s.dataset.chapter);
    s.querySelector(".st-step-num").textContent = ch ? `${ch.n} · ${ch.name}` : "";
  });
}

/** scroll a step or section into view; on phones a card's top goes just below the sticky figure */
function goTo(target) {
  if (!target) return;
  const behavior = reduced.matches ? "auto" : "smooth";
  const isStep = target.classList.contains("st-step");
  if (isStep && narrowMQ.matches) window.scrollBy({ top: target.getBoundingClientRect().top - ($("#story-figure").getBoundingClientRect().bottom + 12), behavior });
  else if (isStep) target.scrollIntoView({ behavior, block: "center" });
  else window.scrollBy({ top: target.getBoundingClientRect().top - ($("#st-bar").getBoundingClientRect().bottom + 8), behavior });
}

/** the "how to read" line and the data table for each step, rebuilt when the setting or disease changes */
function fillSteps() {
  $$(".st-step").forEach((s) => {
    const st = storyState(s.dataset.step, D);
    const body = s.querySelector(".st-step-body");
    s.hidden = !st;
    s.querySelectorAll(".st-step-caption, .st-step-read, .st-table").forEach((e) => e.remove());
    if (!st) return;
    // on narrow screens the figure has no footer, so each card carries the chart's caption and its "how to read" line
    const cap = document.createElement("p");
    cap.className = "st-step-caption";
    cap.textContent = st.caption;
    body.append(cap);
    const read = document.createElement("p");
    read.className = "st-step-read";
    read.innerHTML = `<strong>How to read the chart:</strong> ${esc(st.read)}`;
    body.append(read);
    // every chart's data as a table, kept with its step
    const det = document.createElement("details");
    det.className = "table-view st-table";
    det.innerHTML = `<summary>Show the data as a table</summary><div class="table-slot"></div>${st.table.note ? `<p class="small muted">${esc(st.table.note)}</p>` : ""}`;
    body.append(det);
    det.addEventListener("toggle", () => {
      const slot = det.querySelector(".table-slot");
      if (det.open && !slot.firstChild) renderTable(slot, st.table);
    });
  });
}

function setupObservers() {
  let io = null, ioCh = null;
  const make = () => {
    io?.disconnect(); ioCh?.disconnect();
    const margin = narrowMQ.matches ? "-62% 0px -18% 0px" : "-45% 0px -45% 0px";
    io = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) showStep(en.target.dataset.step); });
    }, { rootMargin: margin, threshold: 0 });
    $$(".st-step").forEach((s) => io.observe(s));
    ioCh = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) setChapter(en.target.dataset.chapter); });
    }, { rootMargin: margin, threshold: 0 });
    $$("[data-chapter]").forEach((s) => ioCh.observe(s));
  };
  make();
  narrowMQ.addEventListener("change", make);
  // keyboard users: focusing a step (or anything in it) shows its figure
  $$(".st-step").forEach((s) => s.addEventListener("focusin", () => { showStep(s.dataset.step); setChapter(s.dataset.chapter); }));
  $("#st-rail").addEventListener("click", (ev) => {
    const a = ev.target.closest("a[data-ch]");
    if (!a) return;
    ev.preventDefault();
    const target = $(a.getAttribute("href"));
    goTo(target);
    const h = target.querySelector("h1, h2, h3");
    if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); }
  });
}

// ------------------------------------------------------------------ the question: the grid of settings
function drawGrid() {
  const k5 = (r) => r.pOutbreak.keep.at(-1), s5 = (r) => r.pOutbreak.stop.at(-1);
  const crisis = D.rows.filter((r) => !CRISIS_EXCLUDE.includes(r.iso)).sort((a, b) => k5(b) - k5(a) || s5(b) - s5(a) || a.name.localeCompare(b.name));
  const bench = D.rows.filter((r) => CRISIS_EXCLUDE.includes(r.iso));
  const tile = (r, benchmark) => {
    const k = k5(r), s = s5(r);
    return `<li><button type="button" class="st-tile" data-iso="${r.iso}" aria-pressed="${r.iso === state.c}"`
      + ` aria-label="${esc(r.name)}${benchmark ? " (benchmark)" : ""}: ${pct(k)} with routine immunisation maintained, ${pct(s)} if it stops">`
      + `<span class="st-tile-name">${esc(SHORT_NAME[r.iso] ?? r.name)}</span>`
      + `<span class="st-tile-row st-k" aria-hidden="true"><i style="--w:${(100 * k).toFixed(1)}%"></i><b>${pct(k)}</b></span>`
      + `<span class="st-tile-row st-s" aria-hidden="true"><i style="--w:${(100 * s).toFixed(1)}%"></i><b>${pct(s)}</b></span>`
      + `</button></li>`;
  };
  $("#st-grid").innerHTML = crisis.map((r) => tile(r, false)).join("");
  $("#st-grid-bench").innerHTML = bench.map((r) => tile(r, true)).join("");
}

// ------------------------------------------------------------------ the setting and disease
function fillText() {
  // a sentence whose condition fails for this setting is not in D.text; its paragraph is hidden
  $$("[data-text]").forEach((el) => {
    const v = D.text[el.dataset.text];
    const ok = typeof v === "string" && v.length > 0;
    el.textContent = ok ? v : "";
    el.hidden = !ok;
  });
  const facts = { dis: D.dis, "n-runs": String(D.ov.runs), "n-years-w": numWord(D.c.years), "n-settings": String(meta.countries.length), "n-sweep": numWord(D.sw?.r0.length ?? 6) };
  for (const [k, v] of Object.entries(facts)) $$(`[data-fact="${k}"]`).forEach((el) => (el.textContent = v));
  $$("[data-explore]").forEach((a) => { a.href = `explore.html?c=${state.c}&d=${state.d}${a.dataset.explore ? `&${a.dataset.explore}` : ""}`; });
  $("#story").setAttribute("aria-label", `The story for ${D.dis} in ${D.name}`);
}

// keep --st-bar-h equal to the bar's real height, so the pinned chart never slides under it
function trackBar() {
  const bar = $(".st-bar");
  if (!bar || !("ResizeObserver" in window)) return;
  new ResizeObserver(() => document.documentElement.style.setProperty("--st-bar-h", `${Math.ceil(bar.offsetHeight)}px`)).observe(bar);
}

function setupControls() {
  const sel = $("#st-setting");
  const crisis = meta.countries.filter((c) => !CRISIS_EXCLUDE.includes(c.iso)).sort((a, b) => a.name.localeCompare(b.name));
  const bench = meta.countries.filter((c) => CRISIS_EXCLUDE.includes(c.iso));
  sel.innerHTML = `<optgroup label="Settings in crisis">${crisis.map((c) => `<option value="${c.iso}">${esc(c.name)}</option>`).join("")}</optgroup>`
    + `<optgroup label="Benchmark">${bench.map((c) => `<option value="${c.iso}">${esc(c.name)}</option>`).join("")}</optgroup>`;
  sel.value = state.c;
  sel.addEventListener("change", () => choose({ c: sel.value }));
  $("#st-disease").addEventListener("click", (ev) => { const b = ev.target.closest("[data-d]"); if (b) choose({ d: b.dataset.d }); });
  [$("#st-grid"), $("#st-grid-bench")].forEach((g) => g.addEventListener("click", (ev) => { const b = ev.target.closest("[data-iso]"); if (b) choose({ c: b.dataset.iso }); }));
}
function showChoice() {
  $("#st-setting").value = state.c;
  $$("#st-disease [data-d]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.d === state.d)));
  $$("#st-grid [data-iso], #st-grid-bench [data-iso]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.iso === state.c)));
}

let loading = 0;
async function choose(next) {
  Object.assign(state, next);
  writeParams(state, DEFAULTS);
  showChoice();
  const my = ++loading;
  document.body.classList.add("st-loading");
  try {
    const d = await loadStory(state.c, state.d);
    if (my !== loading) return;
    D = d;
  } catch (e) {
    console.error(e);
    $("#story-chart").innerHTML = `<p class="chart-error">The story's data could not be loaded. Try reloading the page.</p>`;
    return;
  } finally {
    if (my === loading) document.body.classList.remove("st-loading");
  }
  drawGrid();
  fillText();
  fillSteps();
  if (current) showStep(current, { force: true });
}

async function main() {
  const p = readParams();
  try { meta = await loadMeta(); } catch (e) { console.error(e); return; }
  if (meta.countries.some((c) => c.iso === p.get("c"))) state.c = p.get("c");
  if (meta.diseases.some((d) => d.id === p.get("d"))) state.d = p.get("d");
  setupControls();
  trackBar();
  buildSteps();
  await choose({});
  if (!D) return;
  setupObservers();
  setChapter("question");
  // start on whichever step is in view (a reload part-way down the page), else the first
  const mid = innerHeight / 2;
  const inView = $$(".st-step").find((s) => { const r = s.getBoundingClientRect(); return r.top < mid && r.bottom > mid; });
  await showStep((inView ?? $(".st-step")).dataset.step);
  onRedraw(() => current && showStep(current, { force: true }));
}
main();
