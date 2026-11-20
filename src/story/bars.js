// Story-page bar and dot charts in plain SVG. Page-local because the story needs things the shared drawBars() does not
// do: negative values (differences from baseline), 4px rounded data ends with a 2px surface gap between stacked
// segments, per-bar markers (thresholds, effective susceptibility), highlighted bands, a dot plot, and an entrance
// animation (bars grow from the zero line, dots slide out from zero) for the scrolly transitions.
// Colours are token names ("--sc-disruption"), resolved at draw time, so a redraw picks up the theme.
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
  el.innerHTML = "";
  const W = Math.max(el.clientWidth, 260), H = Math.max(el.clientHeight, 180);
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
    // category label (thinned when the bands are too narrow for them)
    const every = spec.labelEvery ?? (V ? Math.max(1, Math.ceil(33 / band)) : 1);
    if (i % every === 0) {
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
 * Dot plot: one row per category, a dot per series with an optional interval line.
 * spec: { categories, series: [{label, color, values, lo?, hi?}], format, axisLabel, tooltip: (i) => html,
 *         emphasis: [row index], domain }
 */
export function drawDotPlot(el, spec) {
  const { svg, W, H } = svgRoot(el);
  const cats = spec.categories, n = cats.length, ser = spec.series;
  const narrow = W < 520;
  const fmt = spec.format ?? ((v) => `${v}`);
  let hi = 0;
  ser.forEach((s) => s.values.forEach((v, i) => { hi = Math.max(hi, v ?? 0, s.hi?.[i] ?? 0); }));
  const ticks = niceTicks(spec.domain?.[0] ?? 0, spec.domain?.[1] ?? hi, narrow ? 4 : 5);
  const d0 = ticks[0], d1 = ticks[ticks.length - 1];
  const m = { l: narrow ? 104 : 150, r: 16, t: 8, b: 40 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const xp = (v) => m.l + (pw * (v - d0)) / (d1 - d0);
  const band = ph / n;
  const gGrid = node("g", { class: "st-grid" }, svg);
  ticks.forEach((t) => {
    node("line", { x1: r1(xp(t)), x2: r1(xp(t)), y1: m.t, y2: H - m.b, stroke: cssv("--chart-grid") }, gGrid);
    text(gGrid, { x: r1(xp(t)), y: H - m.b + 18, "text-anchor": "middle", class: "st-tick" }, fmt(t));
  });
  if (spec.axisLabel) text(svg, { x: W - m.r, y: H - 4, "text-anchor": "end", class: "st-axis-title" }, spec.axisLabel);
  const rad = Math.max(3.5, Math.min(6, band / 4));
  cats.forEach((c, i) => {
    const cy = m.t + i * band + band / 2;
    if (spec.emphasis?.includes(i)) node("rect", { x: 0, y: r1(cy - band / 2), width: W, height: r1(band), rx: 4, fill: cssv("--chart-band-neutral") }, gGrid);
    node("line", { x1: m.l, x2: W - m.r, y1: r1(cy), y2: r1(cy), stroke: cssv("--chart-grid"), "stroke-dasharray": "2 3" }, gGrid);
    text(svg, { x: m.l - 10, y: r1(cy + 4), "text-anchor": "end", class: `st-cat${spec.emphasis?.includes(i) ? " st-cat-em" : ""}` }, spec.catFormat ? spec.catFormat(c, i, narrow) : c);
    const row = node("g", { class: "st-dotrow" }, svg);
    row.style.setProperty("--d", `${Math.round((i * 420) / n)}ms`);
    ser.forEach((s) => {
      const v = s.values[i];
      if (v == null) return;
      const g = node("g", { class: "st-slide" }, row);
      g.style.setProperty("--dx", `${r1(xp(d0) - xp(v))}px`);
      if (s.lo && s.hi) node("line", { x1: r1(xp(s.lo[i])), x2: r1(xp(s.hi[i])), y1: r1(cy), y2: r1(cy), stroke: cssv(s.color), "stroke-width": 2.5, "stroke-opacity": 0.45, "stroke-linecap": "round" }, g);
      node("circle", { cx: r1(xp(v)), cy: r1(cy), r: rad, fill: cssv(s.color), stroke: cssv("--chart-surface"), "stroke-width": 1.5 }, g);
    });
  });
  node("line", { x1: m.l, x2: m.l, y1: m.t, y2: H - m.b, stroke: cssv("--chart-axis") }, svg);
  if (spec.tooltip) {
    cats.forEach((_, i) => {
      const r = node("rect", { x: 0, y: r1(m.t + i * band), width: W, height: r1(band), class: "st-hit" }, svg);
      hit(r, () => spec.tooltip(i));
    });
  }
  return svg;
}

/** tooltip html: header + rows [{label, color, value, sub}] */
export function tipRows(head, rows) {
  return `<p class="tip-head">${esc(head)}</p>${rows.map((r) => `<p class="tip-row"><i style="background:var(${r.color})"></i>${esc(r.label)}<b>${esc(r.value)}</b></p>${r.sub ? `<p class="tip-sub">${esc(r.sub)}</p>` : ""}`).join("")}`;
}
