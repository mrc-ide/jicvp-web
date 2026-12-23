// Story-page bar and row charts in plain SVG. Page-local because the story needs things the shared drawBars() does not
// do: 4px rounded data ends with a 2px surface gap between stacked segments, whiskers, highlighted bands, and row
// charts on a shared axis (ranges with a reference line, before-and-after pairs, one dot per model run), with an
// entrance animation (bars grow from the zero line, rows fade in one after another) for the scrolly transitions.
// Colours are token names ("--sc-disruption"), resolved at draw time, so a redraw picks up the theme.
import { forgetChart } from "../charts.js";
import { esc } from "../common.js";

const NS = "http://www.w3.org/2000/svg";
export const cssv = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const node = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
};
const text = (parent, attrs, s) => { const t = node("text", attrs, parent); t.textContent = s; return t; };
const r1 = (v) => Math.round(v * 10) / 10;
/** a token holding a number (the mark opacities, which are raised in dark mode so the marks read on a dark surface) */
export const alpha = (name, fallback) => { const v = parseFloat(cssv(name)); return Number.isFinite(v) ? v : fallback; };

/** a row label split over two lines when it is too long for the label column; one line when it fits */
function wrapTwo(s, maxChars) {
  if (s.length <= maxChars) return [s];
  const w = s.split(" ");
  if (w.length < 2) return [s];
  let best = null;
  for (let i = 1; i < w.length; i++) {
    const a = w.slice(0, i).join(" "), b = w.slice(i).join(" ");
    const score = Math.max(a.length, b.length);
    if (!best || score < best.score) best = [a, b, score];
  }
  return [best[0], best[1]];
}
/** Right-aligned row label. A name too long for the label column goes onto a second line where the row is tall enough
 *  for two; in a short row it stays on one line, set smaller so it still fits the column (names are never shortened,
 *  so a chart and the text beside it always call a country the same thing). */
function rowLabel(svg, x, cy, cls, label, maxChars, h) {
  if (label.length <= maxChars) return text(svg, { x, y: r1(cy + 4), "text-anchor": "end", class: cls }, label);
  const lines = wrapTwo(label, maxChars);
  const gap = 11.5;
  if (lines.length === 1 || h < 2 * gap + 4) {
    // one line, shrunk to the width of the column (never below 8.5px, where it would stop being readable)
    const fs = Math.max(8.5, Math.min(12, (12 * maxChars) / label.length));
    return text(svg, { x, y: r1(cy + 4), "text-anchor": "end", class: cls, "font-size": r1(fs) }, label);
  }
  const t = node("text", { x, "text-anchor": "end", class: cls }, svg);
  lines.forEach((s, k) => {
    const sp = node("tspan", { x, y: r1(cy + 4 + (k - 0.5) * gap) }, t);
    sp.textContent = s;
  });
  return t;
}

/** d3-style nice linear ticks covering [lo, hi] */
export function niceTicks(lo, hi, count = 5) {
  if (hi <= lo) hi = lo + 1;
  const span = hi - lo;
  let step = 10 ** Math.floor(Math.log10(span / count));
  const err = (count / span) * step;
  if (err <= 0.15) step *= 10; else if (err <= 0.35) step *= 5; else if (err <= 0.75) step *= 2;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return ticks;
}

/** a bar with rounded corners on its data end only (vertical: top if positive; horizontal: right if positive) */
function barPath(x, y, w, h, orient, neg, r = 4) {
  if (w <= 0 || h <= 0) return "";
  const rr = Math.min(r, orient === "v" ? w / 2 : h / 2, orient === "v" ? h : w);
  if (orient === "v") {
    if (!neg) return `M${r1(x)},${r1(y + h)}V${r1(y + rr)}Q${r1(x)},${r1(y)} ${r1(x + rr)},${r1(y)}H${r1(x + w - rr)}Q${r1(x + w)},${r1(y)} ${r1(x + w)},${r1(y + rr)}V${r1(y + h)}Z`;
    return `M${r1(x)},${r1(y)}V${r1(y + h - rr)}Q${r1(x)},${r1(y + h)} ${r1(x + rr)},${r1(y + h)}H${r1(x + w - rr)}Q${r1(x + w)},${r1(y + h)} ${r1(x + w)},${r1(y + h - rr)}V${r1(y)}Z`;
  }
  if (!neg) return `M${r1(x)},${r1(y)}H${r1(x + w - rr)}Q${r1(x + w)},${r1(y)} ${r1(x + w)},${r1(y + rr)}V${r1(y + h - rr)}Q${r1(x + w)},${r1(y + h)} ${r1(x + w - rr)},${r1(y + h)}H${r1(x)}Z`;
  return `M${r1(x + w)},${r1(y)}H${r1(x + rr)}Q${r1(x)},${r1(y)} ${r1(x)},${r1(y + rr)}V${r1(y + h - rr)}Q${r1(x)},${r1(y + h)} ${r1(x + rr)},${r1(y + h)}H${r1(x + w)}Z`;
}

// ------------------------------------------------------------------ tooltip (same look as the shared chart tooltip)
let tipEl = null;
function tip() {
  if (!tipEl) {
    tipEl = document.createElement("div");
    tipEl.className = "skadi-charts-tooltip st-tip";
    tipEl.style.position = "fixed";
    tipEl.hidden = true;
    document.body.appendChild(tipEl);
    addEventListener("scroll", () => (tipEl.hidden = true), { passive: true });
  }
  return tipEl;
}
function showTip(html, ev) {
  const t = tip();
  t.innerHTML = html;
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = `${Math.max(8, Math.min(ev.clientX + 14, innerWidth - r.width - 8))}px`;
  t.style.top = `${Math.max(8, ev.clientY - r.height - 12)}px`;
}
function hit(target, html) {
  target.addEventListener("pointermove", (ev) => showTip(html(), ev));
  target.addEventListener("pointerdown", (ev) => showTip(html(), ev));
  target.addEventListener("pointerleave", () => (tip().hidden = true));
}
export const hideTip = () => { if (tipEl) tipEl.hidden = true; };

function svgRoot(el) {
  // the story's panels are shared between steps: forget any line chart drawn here before, so a later resize redraws
  // this step's chart rather than bringing the last step's back over it
  forgetChart(el);
  el.innerHTML = "";
  const W = Math.max(el.clientWidth, 260), H = Math.max(el.clientHeight, 96);
  const svg = node("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true", class: "st-svg" }, el);
  return { svg, W, H };
}

/**
 * Bars, vertical ("v") or horizontal ("h"), grouped or stacked, positive or negative.
 * spec: {
 *   orient, categories: [label], series: [{label, color, values, lo?, hi?, colors?: [per-category token]}],
 *   stacked, gap (px between stacked segments, default 2), domain: [min, max], ticks, format (value axis),
 *   valueLabels: (v, i, s) => text | null, markers: [{label, values, color, dash, labelAt?: index, labelText?}],
 *   bands: [{from, to, label}] (category index ranges shaded behind the bars), labelEvery, catFormat,
 *   tooltip: (i) => html, margin: {l, r, t, b}, emphasis: [category index] (bold category label)
 * }
 */
export function drawBarChart(el, spec) {
  const { svg, W, H } = svgRoot(el);
  const orient = spec.orient ?? "v";
  const V = orient === "v";
  const cats = spec.categories, n = cats.length, ser = spec.series;
  const fmt = spec.format ?? ((v) => `${v}`);
  const narrow = W < 520;
  // value extent
  let lo = 0, hi = 0;
  cats.forEach((_, i) => {
    if (spec.stacked) {
      let pos = 0, neg = 0;
      ser.forEach((s) => { const v = s.values[i] ?? 0; if (v >= 0) pos += v; else neg += v; });
      hi = Math.max(hi, pos); lo = Math.min(lo, neg);
    } else {
      ser.forEach((s) => {
        const vals = [s.values[i], s.lo?.[i], s.hi?.[i]].filter((v) => v != null);
        vals.forEach((v) => { hi = Math.max(hi, v); lo = Math.min(lo, v); });
      });
    }
  });
  (spec.markers ?? []).forEach((m) => m.values.forEach((v) => { if (v != null) hi = Math.max(hi, v); }));
  const ticks = spec.ticks ?? niceTicks(spec.domain?.[0] ?? lo, spec.domain?.[1] ?? hi, V ? 5 : narrow ? 4 : 5);
  const d0 = spec.domain?.[0] ?? ticks[0], d1 = spec.domain?.[1] ?? ticks[ticks.length - 1];
  const m = {
    l: spec.margin?.l ?? (V ? 56 : narrow ? 92 : 132),
    r: spec.margin?.r ?? (V ? 12 : 56),
    t: spec.margin?.t ?? (V ? 22 : 8),
    b: spec.margin?.b ?? (V ? 30 : 28),
  };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  // value -> pixel along the value axis (y for vertical, x for horizontal)
  const vp = V ? (v) => m.t + ph * (1 - (v - d0) / (d1 - d0)) : (v) => m.l + (pw * (v - d0)) / (d1 - d0);
  const zero = vp(Math.max(d0, Math.min(d1, 0)));
  const band = (V ? pw : ph) / n;
  const groupW = band * (spec.stacked || ser.length === 1 ? (spec.barShare ?? 0.66) : (spec.barShare ?? 0.8));
  const cp = (i) => (V ? m.l : m.t) + i * band + (band - groupW) / 2; // category start along the category axis
  // how many categories a label is drawn for: enough room for a label of average width plus a small gap, so short
  // labels (the age axis, which carries only the first year of each band) are all drawn where wider ones are thinned
  const catChars = cats.reduce((sum, c, i) => sum + String(spec.catFormat ? spec.catFormat(c, i) : c).length, 0) / Math.max(1, n);
  const everyDefault = V ? Math.max(1, Math.ceil((catChars * 6.6 + 4) / band)) : 1;

  const gGrid = node("g", { class: "st-grid" }, svg);
  const gBand = node("g", { class: "st-bands" }, svg);
  const gBars = node("g", { class: "st-bars" }, svg);
  const gTop = node("g", { class: "st-over" }, svg);

  // grid and value ticks
  ticks.forEach((t) => {
    if (t < d0 - 1e-9 || t > d1 + 1e-9) return;
    const p = vp(t);
    if (V) {
      node("line", { x1: m.l, x2: W - m.r, y1: r1(p), y2: r1(p), stroke: cssv("--chart-grid") }, gGrid);
      text(gGrid, { x: m.l - 8, y: r1(p) + 4, "text-anchor": "end", class: "st-tick" }, fmt(t));
    } else {
      node("line", { x1: r1(p), x2: r1(p), y1: m.t, y2: H - m.b, stroke: cssv("--chart-grid") }, gGrid);
      text(gGrid, { x: r1(p), y: H - m.b + 18, "text-anchor": "middle", class: "st-tick" }, fmt(t));
    }
  });
  // highlighted category ranges
  (spec.bands ?? []).forEach((b) => {
    const a = (V ? m.l : m.t) + b.from * band, len = (b.to - b.from + 1) * band;
    if (V) {
      node("rect", { x: r1(a), y: m.t - 18, width: r1(len), height: ph + 18, fill: cssv("--chart-band-neutral"), rx: 4 }, gBand);
      if (b.label) text(gBand, { x: r1(a + len / 2), y: m.t - 5, "text-anchor": "middle", class: "st-annot st-annot-strong" }, b.label);
    } else {
      node("rect", { x: 0, y: r1(a), width: W, height: r1(len), fill: cssv("--chart-band-neutral"), rx: 4 }, gBand);
    }
  });

  // bars
  const gap = spec.gap ?? 2;
  const labels = [];
  cats.forEach((c, i) => {
    const g = node("g", { class: V ? "st-grow st-grow-y" : "st-grow st-grow-x" }, gBars);
    g.style.transformOrigin = V ? `0 ${r1(zero)}px` : `${r1(zero)}px 0`;
    g.style.setProperty("--d", `${Math.round((i * 360) / Math.max(n, 1))}ms`);
    const start = cp(i);
    if (spec.stacked) {
      let accP = 0, accN = 0;
      const segs = ser.map((s) => {
        const v = s.values[i] ?? 0;
        const a = v >= 0 ? accP : accN, b = a + v;
        if (v >= 0) accP = b; else accN = b;
        return { s, v, a, b };
      });
      const lastPos = segs.map((x) => x.v > 0).lastIndexOf(true);
      segs.forEach(({ s, v, a, b }, j) => {
        if (!v) return;
        let p0 = vp(a), p1 = vp(b);
        // a surface gap between segments: trim the far end of every segment except the outermost
        if (j !== lastPos) p1 += V ? gap / 2 : -gap / 2;
        if (a !== 0) p0 += V ? -gap / 2 : gap / 2;
        const len = Math.abs(p1 - p0);
        const d = V ? barPath(start, Math.min(p0, p1), groupW, len, "v", v < 0, j === lastPos ? 4 : 0)
          : barPath(Math.min(p0, p1), start, len, groupW, "h", v < 0, j === lastPos ? 4 : 0);
        if (d) node("path", { d, fill: cssv(s.colors?.[i] ?? s.color), class: "st-bar" }, g);
      });
    } else {
      const k = ser.length, w = groupW / k;
      ser.forEach((s, j) => {
        const v = s.values[i];
        if (v == null) return;
        const p = vp(v), len = Math.abs(p - zero);
        const off = start + j * w;
        const inner = Math.max(1, w - (k > 1 ? 2 : 0));
        const d = V ? barPath(off, Math.min(p, zero), inner, len, "v", v < 0) : barPath(Math.min(p, zero), off, len, inner, "h", v < 0);
        if (d) node("path", { d, fill: cssv(s.colors?.[i] ?? s.color), class: "st-bar" }, g);
        if (s.lo && s.hi && s.lo[i] != null) {
          const a = vp(s.lo[i]), b = vp(s.hi[i]), mid = off + inner / 2, cap = Math.min(5, inner / 3);
          const wg = node("g", { class: "st-whisker", stroke: cssv("--chart-ink") }, gTop);
          if (V) {
            node("line", { x1: r1(mid), x2: r1(mid), y1: r1(a), y2: r1(b) }, wg);
            node("line", { x1: r1(mid - cap), x2: r1(mid + cap), y1: r1(a), y2: r1(a) }, wg);
            node("line", { x1: r1(mid - cap), x2: r1(mid + cap), y1: r1(b), y2: r1(b) }, wg);
          } else {
            node("line", { y1: r1(mid), y2: r1(mid), x1: r1(a), x2: r1(b) }, wg);
            node("line", { y1: r1(mid - cap), y2: r1(mid + cap), x1: r1(a), x2: r1(a) }, wg);
            node("line", { y1: r1(mid - cap), y2: r1(mid + cap), x1: r1(b), x2: r1(b) }, wg);
          }
        }
        const lab = spec.valueLabels?.(v, i, s, j);
        if (lab) {
          const end = s.hi && s.lo ? (v >= 0 ? Math.max(v, s.hi[i]) : Math.min(v, s.lo[i])) : v;
          const pe = vp(end);
          labels.push(V
            ? { x: off + inner / 2, y: v >= 0 ? pe - 6 : pe + 14, anchor: "middle", s: lab }
            : { x: v >= 0 ? pe + 6 : pe - 6, y: off + inner / 2 + 4, anchor: v >= 0 ? "start" : "end", s: lab });
        }
      });
    }
    // category label (thinned when the bands are too narrow for them; counted back from the last band, so the last
    // category is always labelled and the gaps between labels stay even)
    const every = spec.labelEvery ?? everyDefault;
    if ((n - 1 - i) % every === 0) {
      const s = spec.catFormat ? spec.catFormat(c, i) : c;
      const cls = `st-cat${spec.emphasis?.includes(i) ? " st-cat-em" : ""}`;
      if (V) text(svg, { x: r1(start + groupW / 2), y: H - m.b + 18, "text-anchor": "middle", class: cls }, s);
      else text(svg, { x: m.l - 10, y: r1(start + groupW / 2 + 4), "text-anchor": "end", class: cls }, s);
    }
  });
  // markers: a short ink line across each bar (threshold, effective susceptibility)
  (spec.markers ?? []).forEach((mk) => {
    const gm = node("g", { class: "st-marker" }, gTop);
    mk.values.forEach((v, i) => {
      if (v == null) return;
      const p = vp(v), s0 = cp(i) - 3, s1 = cp(i) + groupW + 3;
      const attrs = { stroke: cssv(mk.color ?? "--chart-threshold"), "stroke-width": mk.width ?? 2, "stroke-dasharray": mk.dash, "stroke-linecap": mk.dash ? "butt" : "round" };
      if (V) node("line", { x1: r1(s0), x2: r1(s1), y1: r1(p), y2: r1(p), ...attrs }, gm);
      else node("line", { y1: r1(s0 - 2), y2: r1(s1 + 2), x1: r1(p), x2: r1(p), ...attrs }, gm);
      const lt = mk.labelText?.(v, i);
      if (lt) {
        if (V) text(gm, { x: r1(s1 + 4), y: r1(p + 4), class: "st-annot" }, lt);
        else text(gm, { x: r1(p), y: r1(s0 - 6), "text-anchor": "middle", class: "st-annot" }, lt);
      }
    });
  });
  // zero / baseline axis
  if (V) node("line", { x1: m.l, x2: W - m.r, y1: r1(zero), y2: r1(zero), stroke: cssv("--chart-axis"), "stroke-width": d0 < 0 ? 1.25 : 1 }, gTop);
  else node("line", { x1: r1(zero), x2: r1(zero), y1: m.t, y2: H - m.b, stroke: cssv("--chart-axis"), "stroke-width": d0 < 0 ? 1.25 : 1 }, gTop);
  const gl = node("g", { class: "st-values" }, gTop);
  labels.forEach((l) => text(gl, { x: r1(l.x), y: r1(l.y), "text-anchor": l.anchor, class: "st-value" }, l.s));
  if (spec.yTitle && V) text(svg, { x: 0, y: 0, transform: `translate(11 ${r1(m.t + ph / 2)}) rotate(-90)`, "text-anchor": "middle", class: "st-axis-title" }, spec.yTitle);
  if (spec.axisLabel) {
    if (V) text(svg, { x: r1(m.l + pw / 2), y: H - 6, "text-anchor": "middle", class: "st-axis-title" }, spec.axisLabel);
    else text(svg, { x: W - m.r, y: H - 4, "text-anchor": "end", class: "st-axis-title" }, spec.axisLabel);
  }
  // hover targets: the whole category band
  if (spec.tooltip) {
    cats.forEach((_, i) => {
      const a = (V ? m.l : m.t) + i * band;
      const r = V ? node("rect", { x: r1(a), y: m.t, width: r1(band), height: ph, class: "st-hit" }, svg)
        : node("rect", { x: 0, y: r1(a), width: W, height: r1(band), class: "st-hit" }, svg);
      hit(r, () => spec.tooltip(i));
    });
  }
  return svg;
}

/**
 * Row chart: one row per setting (or group of runs) on a shared value axis, rows optionally grouped under header rows.
 * A row carries one kind of mark:
 *   range: {lo, q1, med, q3, hi}   a thin line for lo-hi, a thick bar for q1-q3 and a dot at the middle
 *   pair:  {from, to}              a ring at `from`, a dot at `to`, joined by a line (a ring around the dot if equal)
 *   dots:  [{values, color, ring}] one small jittered dot (or ring) per value; `tick` marks one value with a short line
 * spec: {
 *   rows: [{ header, narrowHeader } | { label, narrowLabel, emphasis, color, range | pair | dots, tick }],
 *   color (range marks, unless the row has its own), fromColor, toColor (pairs), domain: [a, b], log, ticks, narrowTicks, format, axisLabel,
 *   ref: { x, label } (a dashed reference line, labelled on the axis), labelWidth: [narrow, wide],
 *   tooltip: (row, index) => html
 * }
 */
export function drawRowChart(el, spec) {
  const { svg, W, H } = svgRoot(el);
  const narrow = W < 520;
  const rows = spec.rows;
  const fmt = spec.format ?? ((v) => `${v}`);
  const [d0, d1] = spec.domain;
  const ticks = (narrow && spec.narrowTicks) || spec.ticks || niceTicks(d0, d1, narrow ? 4 : 5);
  const m = { l: spec.labelWidth?.[narrow ? 0 : 1] ?? (narrow ? 104 : 150), r: 18, t: 2, b: spec.axisLabel ? 40 : 24 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const sc = spec.log ? Math.log : (v) => v;
  const xp = (v) => m.l + (pw * (sc(Math.max(d0, Math.min(d1, v))) - sc(d0))) / (sc(d1) - sc(d0));
  // row slots; a header row is only as tall as its own text (never shorter than 16px, so on a short phone screen a
  // header does not run into the row above it, and never taller than 26px, so it leaves no empty band above the data)
  const nHead = rows.filter((r) => r.header != null).length, nRow = rows.length - nHead;
  const headH = nHead ? Math.max(16, Math.min(26, (0.8 * ph) / (nRow + 0.8 * nHead))) : 0;
  const unit = nRow ? (ph - nHead * headH) / nRow : 0;
  let y = m.t;
  const slots = rows.map((r) => { const h = r.header != null ? headH : unit, s = { y, h, cy: y + h / 2 }; y += h; return s; });
  // gridlines and the reference line are drawn over the data rows only, so they never run through a header
  const blocks = [];
  rows.forEach((r, i) => {
    if (r.header != null) return;
    const last = blocks[blocks.length - 1];
    if (last && last.to === i - 1) last.to = i; else blocks.push({ from: i, to: i });
  });
  const gGrid = node("g", { class: "st-grid" }, svg);
  rows.forEach((r, i) => {
    if (r.emphasis) node("rect", { x: 0, y: r1(slots[i].y), width: W, height: r1(slots[i].h), rx: 4, fill: cssv("--chart-band-neutral") }, gGrid);
  });
  blocks.forEach((b) => {
    const y0 = slots[b.from].y, y1 = slots[b.to].y + slots[b.to].h;
    ticks.forEach((t) => {
      if (spec.ref && Math.abs(t - spec.ref.x) < 1e-9) return;
      node("line", { x1: r1(xp(t)), x2: r1(xp(t)), y1: r1(y0), y2: r1(y1), stroke: cssv("--chart-grid") }, gGrid);
    });
    if (spec.ref) node("line", { x1: r1(xp(spec.ref.x)), x2: r1(xp(spec.ref.x)), y1: r1(y0), y2: r1(y1), stroke: cssv("--chart-threshold"), "stroke-width": 1.5, "stroke-dasharray": "4 3" }, gGrid);
    node("line", { x1: m.l, x2: m.l, y1: r1(y0), y2: r1(y1), stroke: cssv("--chart-axis") }, gGrid);
  });
  ticks.forEach((t) => {
    const isRef = spec.ref && Math.abs(t - spec.ref.x) < 1e-9;
    text(gGrid, { x: r1(xp(t)), y: H - m.b + 16, "text-anchor": "middle", class: isRef ? "st-tick st-tick-ref" : "st-tick" }, isRef ? spec.ref.label : fmt(t));
  });
  if (spec.ref && !ticks.some((t) => Math.abs(t - spec.ref.x) < 1e-9)) text(gGrid, { x: r1(xp(spec.ref.x)), y: H - m.b + 16, "text-anchor": "middle", class: "st-tick st-tick-ref" }, spec.ref.label);
  if (spec.axisLabel) text(svg, { x: r1(m.l + pw / 2), y: H - 5, "text-anchor": "middle", class: "st-axis-title" }, spec.axisLabel);

  const nData = rows.filter((r) => r.header == null).length;
  let k = 0;
  rows.forEach((r, i) => {
    const { cy, h } = slots[i];
    if (r.header != null) {
      text(svg, { x: 0, y: r1(slots[i].y + h - Math.max(3, h * 0.22)), class: "st-rowhead" }, (narrow && r.narrowHeader) || r.header);
      return;
    }
    rowLabel(svg, m.l - 10, cy, `st-cat${r.emphasis ? " st-cat-em" : ""}`, (narrow && r.narrowLabel) || r.label, Math.max(6, Math.floor((m.l - 12) / 6.3)), h);
    const g = node("g", { class: "st-slide" }, svg);
    g.style.setProperty("--dx", "-10px");
    g.style.setProperty("--d", `${Math.round((k++ * 420) / Math.max(nData, 1))}ms`);
    if (r.range) {
      const q = r.range, c = cssv(r.color ?? spec.color);
      node("line", { x1: m.l, x2: W - m.r, y1: r1(cy), y2: r1(cy), stroke: cssv("--chart-grid") }, g);
      node("line", { x1: r1(xp(q.lo)), x2: r1(xp(q.hi)), y1: r1(cy), y2: r1(cy), stroke: c, "stroke-width": 2, "stroke-opacity": alpha("--st-range-soft", 0.5), "stroke-linecap": "round" }, g);
      node("line", { x1: r1(xp(q.q1)), x2: r1(xp(q.q3)), y1: r1(cy), y2: r1(cy), stroke: c, "stroke-width": Math.max(5, Math.min(8, h * 0.34)), "stroke-opacity": alpha("--st-range-strong", 0.55) }, g);
      node("circle", { cx: r1(xp(q.med)), cy: r1(cy), r: Math.max(3.5, Math.min(5, h / 4.5)), fill: c, stroke: cssv("--chart-surface"), "stroke-width": 1.5 }, g);
    } else if (r.pair) {
      const a = xp(r.pair.from), b = xp(r.pair.to), rad = Math.max(3.2, Math.min(4.5, h / 5));
      node("line", { x1: m.l, x2: W - m.r, y1: r1(cy), y2: r1(cy), stroke: cssv("--chart-grid") }, g);
      if (Math.abs(b - a) > 1) node("line", { x1: r1(a), x2: r1(b), y1: r1(cy), y2: r1(cy), stroke: cssv(spec.toColor), "stroke-width": 2, "stroke-opacity": 0.4 }, g);
      node("circle", { cx: r1(a), cy: r1(cy), r: r1(rad + 2.2), fill: cssv("--chart-surface"), stroke: cssv(spec.fromColor), "stroke-width": 2 }, g);
      node("circle", { cx: r1(b), cy: r1(cy), r: r1(rad), fill: cssv(spec.toColor) }, g);
    } else if (r.dots) {
      const spread = Math.min(h * 0.74, 56), rad = narrow ? 2.4 : 3;
      if (isDense(r.dots.flatMap((set) => set.values), d0, d1)) {
        // too many runs to tell apart as dots: a strip whose height is the number of runs in each slice of the axis, the
        // same scale for every set in the row (filled for a plain set, an outline for a ring set)
        const nb = Math.max(24, Math.min(60, Math.round(pw / 12))), bw = (d1 - d0) / nb;
        const counts = r.dots.map((set) => { const c = new Array(nb).fill(0); set.values.forEach((v) => { c[Math.min(nb - 1, Math.max(0, Math.floor((v - d0) / bw)))]++; }); return c; });
        const top = Math.max(1, ...counts.flat()), base = cy + spread / 2;
        r.dots.forEach((set, si) => {
          const c = cssv(set.color), hh = (i) => (counts[si][i] / top) * spread;
          let d = `M${r1(xp(d0))},${r1(base)}`;
          counts[si].forEach((_, i) => { d += `H${r1(xp(d0 + i * bw))}V${r1(base - hh(i))}H${r1(xp(d0 + (i + 1) * bw))}`; });
          d += `V${r1(base)}Z`;
          if (set.ring) node("path", { d, fill: "none", stroke: c, "stroke-width": 1.6, "stroke-opacity": alpha("--st-ring-alpha", 0.85), "stroke-linejoin": "round" }, g);
          else node("path", { d, fill: c, "fill-opacity": alpha("--st-dot-alpha", 0.6) * 0.9 }, g);
        });
        node("line", { x1: m.l, x2: W - m.r, y1: r1(base), y2: r1(base), stroke: cssv("--chart-axis"), "stroke-width": 0.75 }, g);
      } else r.dots.forEach((set, si) => {
        const c = cssv(set.color);
        set.values.forEach((v, j) => {
          // an even, repeatable scatter down the row, so a pile of runs at one time reads as a pile; each set of dots
          // starts at a different point in the sequence, so a ring and a dot do not land on the same spot
          const dy = (((j + 1) * 0.618034 + si * 0.37) % 1 - 0.5) * spread;
          if (set.ring) {
            // a surface-coloured halo, so a ring that falls over a filled dot still reads as two marks
            node("circle", { cx: r1(xp(v)), cy: r1(cy + dy), r: rad + 0.6, fill: "none", stroke: cssv("--chart-surface"), "stroke-width": 3.4 }, g);
            node("circle", { cx: r1(xp(v)), cy: r1(cy + dy), r: rad + 0.6, fill: "none", stroke: c, "stroke-width": 1.4, "stroke-opacity": alpha("--st-ring-alpha", 0.85) }, g);
          } else node("circle", { cx: r1(xp(v)), cy: r1(cy + dy), r: rad, fill: c, "fill-opacity": alpha("--st-dot-alpha", 0.6) }, g);
        });
      });
      // the middle of the row last of all, in a surface-coloured casing, so the dots never bury it
      if (r.tick != null) {
        const y1 = r1(cy - spread / 2 - 3), y2 = r1(cy + spread / 2 + 3), x = r1(xp(r.tick));
        node("line", { x1: x, x2: x, y1, y2, stroke: cssv("--chart-surface"), "stroke-width": 5.5, "stroke-linecap": "round" }, g);
        node("line", { x1: x, x2: x, y1, y2, stroke: cssv("--chart-ink"), "stroke-width": 2.5, "stroke-linecap": "round" }, g);
      }
    }
    if (spec.tooltip) {
      const hitRect = node("rect", { x: 0, y: r1(slots[i].y), width: W, height: r1(h), class: "st-hit" }, svg);
      hit(hitRect, () => spec.tooltip(r, i));
    }
  });
  return svg;
}

/** true when more than `limit` values fall inside a tenth of the axis [d0, d1]: too many dots to tell apart, so the row
 *  is drawn as a density strip instead of one dot per run */
export function isDense(values, d0, d1, limit = 40) {
  const v = [...values].sort((a, b) => a - b), w = (d1 - d0) / 10;
  for (let i = 0, j = 0; i < v.length; i++) {
    while (v[i] - v[j] > w) j++;
    if (i - j + 1 > limit) return true;
  }
  return false;
}

/** tooltip html: header + rows [{label, color, value, sub}] */
export function tipRows(head, rows) {
  return `<p class="tip-head">${esc(head)}</p>${rows.map((r) => `<p class="tip-row"><i style="background:var(${r.color})"></i>${esc(r.label)}<b>${esc(r.value)}</b></p>${r.sub ? `<p class="tip-sub">${esc(r.sub)}</p>` : ""}`).join("")}`;
}
