// Landing page: the opening panel over the globe, at-a-glance tiles and map, and the scrollytelling story (sticky
// figure + step cards). Each step's figure is a declarative state from src/story/steps.js; an IntersectionObserver
// picks the active step and the figure cross-fades to it. Charts redraw on theme change and on resize.
import { $, $$, esc, initPage, onRedraw, setFact } from "../common.js";
import { renderTable } from "../charts.js";
import { hideTip } from "../story/bars.js";
import { ISO, DISEASE, loadStoryData, storyState } from "../story/steps.js";
import { setupHeroMap } from "../story/hero.js";

initPage("story");

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const narrowMQ = matchMedia("(max-width: 899px)");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const briefHref = (iso) => `briefs.html?c=${iso}`;

let D = null;
let current = null;
let token = 0;

/** items: [{label, color: "--var", kind}]; kinds as charts.js setLegend (line, dash, band, dot, box) plus the story's
 *  own (thick, thin, ring, tick, whisker: story.css) */
function setLegend(el, items) {
  el.innerHTML = items.map((it) => {
    const kind = it.kind ?? "line";
    const style = kind === "dash" || kind === "ring" ? `border-color:var(${it.color})` : `background:var(${it.color})`;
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
  const chart = $("#story-chart");
  chart.classList.toggle("is-static", force);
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

// The figure keeps three persistent chart layers of identical size (line charts, SVG bar and row charts, and a
// two-panel layer for the steps that set two measures on one time axis) and shows one. Charts are never drawn into
// elements that are later removed or resized to zero, which keeps the shared chart observers (charts.js) from
// redrawing into detached or hidden elements.
let LAYERS = null;
function layers() {
  if (LAYERS) return LAYERS;
  const c = $("#story-chart");
  c.innerHTML = `<div class="st-layer" data-layer="line"></div><div class="st-layer" data-layer="svg"></div>`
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

// Skadi chart draws its lines at once; give line charts the same entrance as the bars: a left-to-right wipe of the
// plotted data (clip-path on the trace layers only, so axes and labels stay put).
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

// ------------------------------------------------------------------ steps and tables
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
    const target = $(`.st-step[data-step="${b.dataset.go}"]`);
    const behavior = reduced.matches ? "auto" : "smooth";
    // on phones the cards pass under the sticky figure, so the card's top goes just below the figure, not to the centre
    if (target && narrowMQ.matches) window.scrollBy({ top: target.getBoundingClientRect().top - ($("#story-figure").getBoundingClientRect().bottom + 12), behavior });
    else target?.scrollIntoView({ behavior, block: "center" });
    showStep(b.dataset.go);
  });
  steps.forEach((s, i) => {
    s.querySelector(".st-step-num").textContent = `${i + 1} of ${steps.length}`;
    const st = storyState(s.dataset.step, D);
    if (!st) return;
    // on narrow screens the figure has no footer, so each card carries its "how to read" line
    let read = s.querySelector(".st-step-read");
    if (!read) { read = document.createElement("p"); read.className = "st-step-read"; s.querySelector(".st-step-body").append(read); }
    read.innerHTML = `<strong>How to read the chart:</strong> ${esc(st.read)}`;
    // every chart's data as a table, kept with its step
    const det = document.createElement("details");
    det.className = "table-view st-table";
    det.innerHTML = `<summary>Show the data as a table</summary><div class="table-slot"></div>${st.table.note ? `<p class="small muted">${esc(st.table.note)}</p>` : ""}`;
    s.querySelector(".st-step-body").append(det);
    det.addEventListener("toggle", () => {
      const slot = det.querySelector(".table-slot");
      if (det.open && !slot.firstChild) renderTable(slot, st.table);
    }, { once: false });
  });
}

function setupObserver() {
  let io = null;
  const make = () => {
    io?.disconnect();
    io = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) showStep(en.target.dataset.step); });
    }, { rootMargin: narrowMQ.matches ? "-62% 0px -18% 0px" : "-45% 0px -45% 0px", threshold: 0 });
    $$(".st-step").forEach((s) => io.observe(s));
  };
  make();
  narrowMQ.addEventListener("change", make);
  // keyboard users: focusing a step (or anything in it) shows its figure
  $$(".st-step").forEach((s) => s.addEventListener("focusin", () => showStep(s.dataset.step)));
}

// ------------------------------------------------------------------ hero and facts
function fillFacts() {
  for (const [k, v] of Object.entries(D.f)) setFact(k, v);
  // the list of settings under the map
  const list = $("#st-map-list");
  if (list) {
    list.innerHTML = [...D.meta.countries].sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => `<li><a href="${briefHref(c.iso)}" data-iso="${c.iso}"${c.iso === ISO ? ' class="is-focus"' : ""}>${esc(c.name)}</a></li>`).join("");
    list.addEventListener("pointerover", (ev) => mapHighlight(ev.target.closest("a")?.dataset.iso));
    list.addEventListener("focusin", (ev) => mapHighlight(ev.target.closest("a")?.dataset.iso));
    list.addEventListener("pointerout", () => mapHighlight(null));
    list.addEventListener("focusout", () => mapHighlight(null));
  }
}
function mapHighlight(iso) {
  $$(".st-map .is-hover").forEach((e) => e.classList.remove("is-hover"));
  if (iso) $$(`.st-map [data-iso="${iso}"]`).forEach((e) => e.classList.add("is-hover"));
}

async function main() {
  setupHeroMap($(".st-map"), { focusIso: ISO, focusLabel: ["Palestine", "The setting in this story"], briefHref });
  try {
    D = await loadStoryData();
  } catch (e) {
    console.error(e);
    $("#story-chart").innerHTML = `<p class="chart-error">The story's data could not be loaded. Try reloading the page.</p>`;
    return;
  }
  fillFacts();
  buildSteps();
  setupObserver();
  // start on whichever step is in view (a reload part-way down the page), else the first
  const mid = innerHeight / 2;
  const inView = $$(".st-step").find((s) => { const r = s.getBoundingClientRect(); return r.top < mid && r.bottom > mid; });
  await showStep((inView ?? $(".st-step")).dataset.step);
  onRedraw(() => current && showStep(current, { force: true }));
  // links that open the explorer at the story's setting
  $$("[data-explore]").forEach((a) => { a.href = `explore.html?c=${ISO}&d=${DISEASE}${a.dataset.explore ? `&${a.dataset.explore}` : ""}`; });
}
main();
