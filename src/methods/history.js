// Small inline SVG charts for the methods page: modelled infections per year in the site's historical run (the middle
// world and the range across worlds) against WHO-reported cases, on a logarithmic scale. One panel per setting, all
// on the same axes (small multiples). Like the model diagrams (diagram.js), colours come from CSS classes that use the
// design tokens (src/css/methods.css), so the charts follow the light and dark themes without being redrawn, and the
// page does not need the charting library. Hovering or touching a year shows its values; the same numbers are in the
// table under the figure.
import { esc } from "../common.js";

const W = 360, H = 236, M = { l: 44, r: 10, t: 12, b: 26 };
const PW = W - M.l - M.r, PH = H - M.t - M.b;
const POWER = ["1", "10", "100", "1k", "10k", "100k", "1m", "10m", "100m"];

/** the powers of ten the panels share: from 1 up to the first power of ten above every value */
export function historyExtent(panels) {
  const top = Math.max(10, ...panels.flatMap((p) => [...p.hi, ...p.reported.filter((v) => v != null)]));
  return { lo: 0, hi: Math.min(POWER.length - 1, Math.ceil(Math.log10(top))) };
}

/**
 * One panel. p: { id, name, years, reported (null where not reported), med, lo, hi }; ext from historyExtent().
 * Values below 1 (years with no reported cases) cannot be drawn on a logarithmic scale and are left out.
 */
export function historySVG(p, ext) {
  const y0 = p.years[0], y1 = p.years[p.years.length - 1];
  const x = (yr) => M.l + ((yr - y0) / (y1 - y0)) * PW;
  const y = (v) => M.t + PH * (1 - (Math.log10(Math.max(v, 10 ** ext.lo)) - ext.lo) / (ext.hi - ext.lo));
  const f = (v) => v.toFixed(1);
  const grid = [];
  for (let k = ext.lo; k <= ext.hi; k++) {
    const yy = f(y(10 ** k));
    grid.push(`<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${yy}" y2="${yy}"/><text class="tick" x="${M.l - 6}" y="${yy}" dy="0.32em" text-anchor="end">${POWER[k]}</text>`);
  }
  const xt = p.years.filter((yr) => yr % 5 === 0).map((yr) => `<line class="axis" x1="${f(x(yr))}" x2="${f(x(yr))}" y1="${M.t + PH}" y2="${M.t + PH + 4}"/><text class="tick" x="${f(x(yr))}" y="${M.t + PH + 17}" text-anchor="middle">${yr}</text>`);
  const band = `M${p.years.map((yr, i) => `${f(x(yr))},${f(y(p.hi[i]))}`).join("L")}L${p.years.map((yr, i) => `${f(x(yr))},${f(y(p.lo[i]))}`).reverse().join("L")}Z`;
  const line = `M${p.years.map((yr, i) => `${f(x(yr))},${f(y(p.med[i]))}`).join("L")}`;
  // reported cases: a line through consecutive reported years, and a point for each
  let rep = "", pen = false;
  const dots = [];
  p.years.forEach((yr, i) => {
    const v = p.reported[i];
    if (v == null || v < 1) { pen = false; return; }
    rep += `${pen ? "L" : "M"}${f(x(yr))},${f(y(v))}`;
    pen = true;
    dots.push(`<circle class="pt-rep" cx="${f(x(yr))}" cy="${f(y(v))}" r="3"/>`);
  });
  const step = PW / (p.years.length - 1);
  const hits = p.years.map((yr, i) => `<rect class="hit" data-i="${i}" x="${f(x(yr) - step / 2)}" y="${M.t}" width="${f(step)}" height="${PH}"/>`);
  return `<svg class="mx-svg mx-hist-svg" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${p.id}-t ${p.id}-d" focusable="false">` +
    `<title id="${p.id}-t">${esc(p.name)}: modelled infections and reported cases per year</title><desc id="${p.id}-d">${esc(p.desc)}</desc>` +
    `<g class="frame">${grid.join("")}<line class="axis" x1="${M.l}" x2="${W - M.r}" y1="${M.t + PH}" y2="${M.t + PH}"/>${xt.join("")}</g>` +
    `<path class="band" d="${band}"/><path class="ln-model" d="${line}"/>` +
    (rep ? `<path class="ln-rep" d="${rep}"/>` : "") + dots.join("") +
    `<line class="cross" x1="0" x2="0" y1="${M.t}" y2="${M.t + PH}" visibility="hidden"/>` +
    `<g class="hits">${hits.join("")}</g></svg>`;
}

// ------------------------------------------------------------------ hover layer
let tipEl = null;
function tip() {
  if (!tipEl) {
    tipEl = document.createElement("div");
    tipEl.className = "skadi-charts-tooltip";
    tipEl.style.position = "fixed";
    tipEl.style.pointerEvents = "none";
    tipEl.hidden = true;
    document.body.appendChild(tipEl);
  }
  return tipEl;
}

/** show a year's values on hover or touch; html(i) gives the tooltip content for year index i */
export function attachHistoryHover(svg, html) {
  const cross = svg.querySelector(".cross");
  const hide = () => { tip().hidden = true; cross.setAttribute("visibility", "hidden"); };
  svg.addEventListener("pointermove", (ev) => {
    const hit = ev.target.closest?.(".hit");
    if (!hit) return hide();
    const t = tip();
    t.innerHTML = html(+hit.dataset.i);
    t.hidden = false;
    const cx = +hit.getAttribute("x") + +hit.getAttribute("width") / 2;
    cross.setAttribute("x1", cx);
    cross.setAttribute("x2", cx);
    cross.setAttribute("visibility", "visible");
    const r = t.getBoundingClientRect();
    t.style.left = `${Math.max(8, Math.min(ev.clientX + 14, innerWidth - r.width - 8))}px`;
    t.style.top = `${Math.max(8, ev.clientY - r.height - 12)}px`;
  });
  svg.addEventListener("pointerleave", hide);
  addEventListener("scroll", hide, { passive: true });
}
