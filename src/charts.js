// Charts. Time series use Skadi chart (@reside-ic/skadi-chart 1.1.17, the d3 library behind static Wodin / Skadi),
// wrapped so one function draws every line chart and styling stays in one place. Skadi chart's reactivity pattern is
// "rebuild the chart", so we redraw. Bars (age profiles, rankings) are not in skadi-chart 1.x, so drawBars() draws them
// as plain SVG with the same tokens.
//
// Fixes over the cholera explorer's wrapper (see NOTES_FOR_SKADI.md):
//   * the tooltip element's class is .skadi-charts-tooltip (styled in base.css with a z-index), so tooltips work
//   * makeResponsive() is not used: it adds a ResizeObserver and a window listener on every redraw; we keep one
//     observer per container that redraws the last spec when the width changes
//   * animationDuration 0 is ignored by skadi-chart (falsy), so reduced motion passes 1
import * as S from "@reside-ic/skadi-chart";
import { esc } from "./common.js";

export const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// ------------------------------------------------------------------ annotation layer (bands, spans, lines, labels)
function makeAnnotationLayer({ series = [], refLines = [], hlines = [], bands = [], spans = [], vlines = [], directLabels = false }) {
  return class AnnotationLayer extends S.OptionalLayer {
    constructor() { super(); this.type = S.LayerType.Custom; }
    draw(layerArgs) {
      const svg = layerArgs.coreLayers[S.LayerType.Svg];
      const { x, y } = layerArgs.scaleConfig.numericalScales;
      const under = svg.insert("g", ":first-child").attr("class", "annot-under").attr("aria-hidden", "true");
      const [y0, y1] = y.range();
      const top = Math.min(y0, y1), bottom = Math.max(y0, y1);
      const [xr0, xr1] = x.range();
      const xl = Math.min(xr0, xr1), xr = Math.max(xr0, xr1);
      const xc = (v) => Math.min(Math.max(x(v), xl), xr);
      const [d0, d1] = y.domain();
      const yc = (v) => y(Math.min(Math.max(v, Math.min(d0, d1)), Math.max(d0, d1)));
      spans.forEach((sp) => {
        const a = xc(sp.from), b = xc(sp.to);
        if (b <= a) return;
        under.append("rect").attr("x", a).attr("width", Math.max(1, b - a)).attr("y", top).attr("height", bottom - top)
          .attr("fill", css(sp.color ?? "--chart-band-neutral"));
        if (sp.label) {
          under.append("text").attr("x", a + 4).attr("y", top + 12).attr("class", "annot-text").text(sp.label);
        }
      });
      bands.forEach((b) => {
        const pts = b.points.filter((p) => p.lo != null && p.hi != null);
        if (!pts.length) return;
        const upper = pts.map((p) => `${x(p.x)},${yc(p.hi)}`);
        const lower = pts.slice().reverse().map((p) => `${x(p.x)},${yc(p.lo)}`);
        under.append("path").attr("d", `M${upper.join("L")}L${lower.join("L")}Z`)
          .attr("fill", css(b.color)).attr("opacity", b.opacity ?? 0.16);
      });
      const g = svg.append("g").attr("class", "annot").attr("aria-hidden", "true");
      vlines.forEach((v) => {
        const px = x(v.x);
        if (px < xl - 0.5 || px > xr + 0.5) return;
        g.append("line").attr("x1", px).attr("x2", px).attr("y1", top).attr("y2", bottom)
          .attr("stroke", css("--chart-threshold")).attr("stroke-width", 1).attr("stroke-dasharray", v.dash ?? "3 3").attr("opacity", 0.7);
        if (!v.label) return;
        if (v.chip) {
          // the label sits at the top of the plot area on a surface-coloured chip, on whichever side of the line has
          // room, so it never lies on the line itself or on a curve
          const left = px > (xl + xr) / 2; // line in the right-hand half: the label goes to its left
          const w = v.label.length * 6.5 + 12, h = 18;
          const x0 = left ? px - 6 - w : px + 6;
          g.append("rect").attr("x", Math.min(Math.max(x0, xl), xr - w)).attr("y", top + 1).attr("width", w).attr("height", h)
            .attr("rx", 4).attr("fill", css("--chart-surface")).attr("stroke", css("--border"));
          g.append("text").attr("x", Math.min(Math.max(x0, xl), xr - w) + w / 2).attr("y", top + 13)
            .attr("text-anchor", "middle").attr("class", "annot-text").attr("fill", css("--text-primary"))
            .attr("font-weight", 600).text(v.label);
          return;
        }
        g.append("text").attr("x", px + (v.anchor === "end" ? -5 : 5)).attr("y", top + (v.dy ?? 12))
          .attr("text-anchor", v.anchor ?? "start").attr("class", "annot-text").text(v.label);
      });
      hlines.forEach((h) => {
        if (h.y < Math.min(d0, d1) || h.y > Math.max(d0, d1)) return;
        g.append("line").attr("x1", xl).attr("x2", xr).attr("y1", y(h.y)).attr("y2", y(h.y))
          .attr("stroke", css(h.color ?? "--chart-threshold")).attr("stroke-width", 1.5).attr("stroke-dasharray", h.dash ?? "4 3");
        if (h.label) {
          g.append("text").attr("x", h.anchor === "start" ? xl + 4 : xr - 4).attr("y", y(h.y) + (h.dy ?? -6))
            .attr("text-anchor", h.anchor ?? "end").attr("class", "annot-text").text(h.label);
        }
      });
      refLines.forEach((r) => {
        const pts = r.points.map((p) => [x(p.x), y(p.y)]);
        g.append("path").attr("d", `M${pts.map((p) => p.join(",")).join("L")}`)
          .attr("fill", "none").attr("stroke", css("--chart-threshold")).attr("stroke-width", 1).attr("stroke-dasharray", "4 4");
        if (r.label) {
          const end = pts[pts.length - 1];
          g.append("text").attr("x", end[0] - 4).attr("y", end[1] + (r.labelDy ?? -6)).attr("text-anchor", "end").attr("class", "annot-text").text(r.label);
        }
      });
      if (directLabels) {
        const labs = series.filter((s) => s.label && s.points.length).map((s) => {
          const last = s.points[s.points.length - 1];
          return { text: s.label, x: x(last.x) + 8, y: yc(last.y), color: s.color };
        }).sort((a, b) => a.y - b.y);
        const gap = 15;
        for (let i = 1; i < labs.length; i++) labs[i].y = Math.max(labs[i].y, labs[i - 1].y + gap);
        const over = labs.length ? labs[labs.length - 1].y - bottom : 0;
        if (over > 0) labs.forEach((l) => (l.y -= over));
        for (let i = labs.length - 2; i >= 0; i--) labs[i].y = Math.min(labs[i].y, labs[i + 1].y - gap);
        labs.forEach((l) => g.append("text").attr("x", l.x).attr("y", l.y + 4).attr("class", "direct-label").text(l.text));
      }
    }
  };
}

// ------------------------------------------------------------------ responsive redraw (one observer per element)
const specs = new WeakMap();
const observers = new WeakMap();
function observe(el, redraw) {
  if (observers.has(el)) return;
  let w = el.clientWidth, h = el.clientHeight, t = null;
  const ro = new ResizeObserver(() => {
    if (!el.isConnected) { ro.disconnect(); observers.delete(el); return; }
    if (el.clientWidth < 2 || el.clientHeight < 2) return;
    if (Math.abs(el.clientWidth - w) < 2 && Math.abs(el.clientHeight - h) < 2) return;
    w = el.clientWidth;
    h = el.clientHeight;
    clearTimeout(t);
    t = setTimeout(() => redraw(el), 120);
  });
  ro.observe(el);
  observers.set(el, ro);
}
export function redraw(el) {
  const s = specs.get(el);
  if (!s) return;
  if (s.kind === "line") drawChart(el, s.spec);
  else drawBars(el, s.spec);
}

/** Forget the chart last drawn into el. Anything else that draws into a shared element (the story's own SVG charts,
 *  which share the figure's panels between steps) calls this first, so a later resize cannot bring the old chart back
 *  over the new one. The page redraws the chart it is showing itself. */
export function forgetChart(el) {
  specs.delete(el);
}

/**
 * Draw a line chart into el (rebuilt on each call).
 * spec: series [{name, label, color: "--sc-baseline", points:[{x,y}], dash, width}], bands [{color, points:[{x,lo,hi}]}],
 *       spans, vlines, hlines, refLines, x/y {label, start, end, format, count}, log, tooltip(point)->html,
 *       directLabels, leftMargin, rightMargin
 */
export function drawChart(el, spec) {
  specs.set(el, { kind: "line", spec });
  observe(el, redraw);

  // not laid out yet (inside something hidden, or a page with no viewport): skadi-chart sizes the plot as the
  // element's size less the margins, which would be negative. The observer draws it once the element has a size.
  if (el.clientWidth < 2 || el.clientHeight < 2) return null;
  const series = spec.series ?? [];
  const lines = series.filter((s) => s.points.length).map((s) => ({
    points: spec.log ? s.points.filter((p) => p.y > 0) : s.points,
    style: { strokeColor: css(s.color), strokeWidth: s.width ?? 2, strokeDasharray: s.dash, opacity: s.opacity ?? 1 },
    metadata: { series: s.name, label: s.label, color: s.color },
  }));
  const scatter = (spec.scatter ?? []).flatMap((sc) => sc.points.map((p) => ({
    x: p.x, y: p.y, style: { radius: sc.radius ?? 3.5, color: css(sc.color), opacity: sc.opacity ?? 0.9 },
    metadata: { series: sc.name, ...(p.meta ?? {}) },
  })));
  // points marked hollow (built on few runs) are redrawn below as rings: skadi-chart draws filled circles only
  const hollow = (spec.scatter ?? []).flatMap((sc) => sc.points.map((p) => !!p.hollow));
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const chart = new S.Chart({
    animationDuration: reduced ? 1 : 300,
    logScale: { y: !!spec.log, x: false },
    tickConfig: {
      numerical: {
        x: { formatter: spec.x?.format ?? ((v) => `${v}`), count: spec.x?.count ?? 6 },
        y: { formatter: spec.y?.format ?? ((v) => `${v}`), count: spec.y?.count ?? 5 },
      },
    },
  })
    .addAxes({ x: spec.x?.label ?? "", y: spec.y?.label ?? "" }, { x: 0.22, y: 0.2 })
    .addGridLines({ x: { enabled: false }, y: { enabled: !spec.noGrid } });
  if (lines.length) chart.addTraces(lines, { RDPEpsilon: null });
  if (scatter.length) chart.addScatterPoints(scatter);
  if (spec.tooltip) chart.addTooltips(spec.tooltip, spec.tooltipRadius ?? 30, spec.tooltipAxis ?? "x");
  const Annot = makeAnnotationLayer({ series, refLines: spec.refLines, hlines: spec.hlines, bands: spec.bands, spans: spec.spans, vlines: spec.vlines, directLabels: !!spec.directLabels && el.clientWidth >= 520 });
  chart.addCustomLayer(new Annot());
  const extents = {};
  if (spec.x?.start != null || spec.x?.end != null) extents.x = { start: spec.x.start, end: spec.x.end };
  if (spec.y?.start != null || spec.y?.end != null) extents.y = { start: spec.y.start, end: spec.y.end };
  el.innerHTML = "";
  try {
    chart.appendTo(el, extents, undefined, undefined, {
      left: spec.leftMargin ?? 64,
      right: spec.directLabels && el.clientWidth >= 520 ? spec.rightMargin ?? 120 : 18,
      top: 14,
      bottom: spec.x?.label ? 46 : 30,
    });
  } catch (e) {
    chartFailed(el, e);
    return null;
  }
  el.querySelectorAll("svg").forEach((svg) => svg.setAttribute("aria-hidden", "true"));
  if (hollow.some(Boolean)) {
    el.querySelectorAll("circle[id]").forEach((c) => {
      const k = /^scatter.*-(\d+)$/i.exec(c.id);
      if (!k || !hollow[+k[1]]) return;
      c.setAttribute("stroke", c.getAttribute("fill"));
      c.setAttribute("stroke-width", "1.75");
      c.setAttribute("fill", css("--chart-surface"));
    });
  }
  return chart;
}

export function chartFailed(el, e) {
  console.error(e);
  el.innerHTML = `<p class="chart-error">This chart could not be drawn. The numbers are in the table below.</p>`;
}

// ------------------------------------------------------------------ bars (plain SVG)
const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
};
function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/**
 * Vertical (default) or horizontal bars, grouped or stacked.
 * spec: { categories: [labels], series: [{name, label, color, values: [..], lo?: [..], hi?: [..]}],
 *         stacked, horizontal, percent (stack to 100%), y: {label, format, max}, valueLabels: fn|null,
 *         hlines: [{y, label}], tooltip: (cat, i) => html, leftMargin }
 */
export function drawBars(el, spec) {
  specs.set(el, { kind: "bars", spec });
  observe(el, redraw);
  el.innerHTML = "";
  const W = Math.max(el.clientWidth, 260), H = Math.max(el.clientHeight, 160);
  const cats = spec.categories, ser = spec.series;
  const horiz = !!spec.horizontal;
  const fmt = spec.y?.format ?? ((v) => `${v}`);
  const totals = cats.map((_, i) => ser.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const maxV = spec.percent ? 1 : spec.y?.max ?? niceMax(Math.max(1e-9, ...(spec.stacked ? totals : ser.flatMap((s) => s.values.map((v, i) => Math.max(v ?? 0, s.hi?.[i] ?? 0)))), ...(spec.hlines ?? []).map((h) => h.y)));
  const m = { l: spec.leftMargin ?? (horiz ? 140 : 56), r: horiz ? 56 : 12, t: 10, b: horiz ? 30 : (spec.x?.label ? 52 : 36) };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const svg = svgEl("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" }, el);
  const g = svgEl("g", { transform: `translate(${m.l},${m.t})` }, svg);
  const n = cats.length, band = (horiz ? ph : pw) / n, inner = band * 0.72;
  const val = (v) => (v / maxV) * (horiz ? pw : ph);
  // grid + value axis
  const ticks = 5;
  for (let k = 0; k <= ticks; k++) {
    const v = (maxV * k) / ticks, p = val(v);
    if (horiz) {
      svgEl("line", { x1: p, x2: p, y1: 0, y2: ph, stroke: css("--chart-grid") }, g);
      const t = svgEl("text", { x: p, y: ph + 18, "text-anchor": "middle" }, g); t.textContent = spec.percent ? `${Math.round(v * 100)}%` : fmt(v);
    } else {
      svgEl("line", { x1: 0, x2: pw, y1: ph - p, y2: ph - p, stroke: css("--chart-grid") }, g);
      const t = svgEl("text", { x: -8, y: ph - p + 4, "text-anchor": "end" }, g); t.textContent = spec.percent ? `${Math.round(v * 100)}%` : fmt(v);
    }
  }
  const tip = spec.tooltip ? ensureTip() : null;
  cats.forEach((c, i) => {
    const o = i * band + (band - inner) / 2;
    let acc = 0;
    const tot = spec.percent ? totals[i] || 1 : 1;
    ser.forEach((s, j) => {
      const raw = s.values[i] ?? 0, v = raw / tot;
      const w = spec.stacked ? inner : inner / ser.length;
      const off = spec.stacked ? o : o + j * w;
      const a = val(spec.stacked ? acc : 0), len = Math.max(0, val(v));
      const r = horiz
        ? svgEl("rect", { x: a, y: off, width: len, height: Math.max(1, w - (spec.stacked ? 0 : 2)), fill: css(s.color), rx: spec.stacked ? 0 : 2 }, g)
        : svgEl("rect", { x: off, y: ph - a - len, width: Math.max(1, w - (spec.stacked ? 0 : 2)), height: len, fill: css(s.color), rx: spec.stacked ? 0 : 2 }, g);
      if (spec.stacked && j > 0) r.setAttribute(horiz ? "x" : "y", horiz ? a + 1 : ph - a - len);
      if (s.lo && s.hi && !spec.stacked) {
        const lo = val(s.lo[i] ?? raw), hi = val(s.hi[i] ?? raw), mid = off + (w - 2) / 2;
        if (horiz) svgEl("line", { x1: lo, x2: hi, y1: mid, y2: mid, stroke: css("--chart-ink"), "stroke-width": 1.2 }, g);
        else svgEl("line", { x1: mid, x2: mid, y1: ph - lo, y2: ph - hi, stroke: css("--chart-ink"), "stroke-width": 1.2 }, g);
      }
      if (spec.valueLabels && !spec.stacked) {
        const t = svgEl("text", horiz ? { x: val(Math.max(raw, s.hi?.[i] ?? 0)) + 5, y: off + w / 2 + 4, class: "bar-label" } : { x: off + w / 2 - 1, y: ph - val(Math.max(raw, s.hi?.[i] ?? 0)) - 5, "text-anchor": "middle", class: "bar-label" }, g);
        t.textContent = spec.valueLabels(raw, i, s);
      }
      acc += v;
    });
    const t = horiz
      ? svgEl("text", { x: -8, y: o + inner / 2 + 4, "text-anchor": "end" }, g)
      : svgEl("text", { x: o + inner / 2, y: ph + 16, "text-anchor": "middle" }, g);
    t.textContent = c;
    if (!horiz && n > 10 && W < 640 && i % (W < 440 ? 4 : 2) !== 0 && i !== n - 1) t.textContent = "";
    if (tip) {
      const hit = horiz ? svgEl("rect", { x: 0, y: i * band, width: pw, height: band, fill: "transparent" }, g) : svgEl("rect", { x: i * band, y: 0, width: band, height: ph, fill: "transparent" }, g);
      hit.addEventListener("mousemove", (ev) => showTip(tip, spec.tooltip(c, i), ev));
      hit.addEventListener("mouseleave", () => (tip.hidden = true));
    }
  });
  (spec.hlines ?? []).forEach((h) => {
    const p = val(h.y);
    if (horiz) {
      svgEl("line", { x1: p, x2: p, y1: -4, y2: ph, stroke: css("--chart-threshold"), "stroke-dasharray": "4 3", "stroke-width": 1.5 }, g);
      if (h.label) { const t = svgEl("text", { x: p + 4, y: 8, class: "annot-text" }, g); t.textContent = h.label; }
    } else {
      svgEl("line", { x1: 0, x2: pw, y1: ph - p, y2: ph - p, stroke: css("--chart-threshold"), "stroke-dasharray": "4 3", "stroke-width": 1.5 }, g);
      if (h.label) { const t = svgEl("text", { x: pw - 4, y: ph - p - 6, "text-anchor": "end", class: "annot-text" }, g); t.textContent = h.label; }
    }
  });
  svgEl("line", horiz ? { x1: 0, x2: 0, y1: 0, y2: ph, stroke: css("--chart-axis") } : { x1: 0, x2: pw, y1: ph, y2: ph, stroke: css("--chart-axis") }, g);
  if (spec.x?.label) { const t = svgEl("text", { x: pw / 2, y: ph + 40, "text-anchor": "middle" }, g); t.textContent = spec.x.label; }
  if (spec.y?.label) {
    const t = horiz ? svgEl("text", { x: pw / 2, y: ph + 30, "text-anchor": "middle" }, g) : svgEl("text", { transform: `translate(${-m.l + 14},${ph / 2}) rotate(-90)`, "text-anchor": "middle" }, g);
    t.textContent = spec.y.label;
  }
}
let tipEl = null;
function ensureTip() {
  if (!tipEl) { tipEl = document.createElement("div"); tipEl.className = "skadi-charts-tooltip"; tipEl.style.position = "fixed"; tipEl.hidden = true; document.body.appendChild(tipEl); }
  return tipEl;
}
function showTip(t, html, ev) {
  t.innerHTML = html;
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = `${Math.min(ev.clientX + 14, innerWidth - r.width - 8)}px`;
  t.style.top = `${Math.max(8, ev.clientY - r.height - 10)}px`;
}

// ------------------------------------------------------------------ tables, legends, tooltips
export function renderTable(el, { caption, columns, rows }) {
  const head = columns.map((c) => `<th scope="col">${esc(c.label)}</th>`).join("");
  const body = rows.map((r) => `<tr>${columns.map((c, i) => {
    const v = c.format ? c.format(r[c.key], r) : r[c.key] ?? "–";
    return i === 0 ? `<th scope="row">${esc(v)}</th>` : `<td>${esc(v)}</td>`;
  }).join("")}</tr>`).join("");
  el.innerHTML = `<div class="table-scroll"><table class="data"><caption>${esc(caption)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** items: [{label, color: "--var", kind: line|dash|band|dot|box}] */
export function setLegend(el, items) {
  el.innerHTML = items.map((it) => {
    const kind = it.kind ?? "line";
    const style = kind === "dash" ? `border-top-color:var(${it.color})` : `background:var(${it.color})`;
    return `<li><i class="key key-${kind}" style="${style}"></i>${esc(it.label)}</li>`;
  }).join("");
}

/** tooltip html for a time-series point: header + rows [{label, color, value}] */
export function tipHTML(head, rows) {
  return `<p class="tip-head">${esc(head)}</p>${rows.map((r) => `<p class="tip-row"><i style="background:var(${r.color})"></i>${esc(r.label)}<b>${esc(r.value)}</b></p>`).join("")}`;
}

/** a standard figure block: returns {chart, legend, caption, table} elements inside root */
export function figureParts(root) {
  return {
    chart: root.querySelector(".chart"),
    legend: root.querySelector(".legend"),
    caption: root.querySelector(".fig-caption"),
    table: root.querySelector(".table-slot"),
    title: root.querySelector(".fig-title"),
  };
}
