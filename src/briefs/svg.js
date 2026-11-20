// Small SVG charts for the country briefs that src/charts.js does not cover: bars that can go below zero, with 95%
// intervals and sparse category labels (yearly contrasts, reported cases), and a dot strip that ranks one setting
// among all modelled settings. Same tokens and tooltip element as src/charts.js; colours are read at draw time, so
// the page redraws them on theme change and before printing.
import { css } from "../charts.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
};
const text = (parent, attrs, s) => { const t = el("text", attrs, parent); t.textContent = s; return t; };

// ------------------------------------------------------------------ tooltip (the .skadi-charts-tooltip element style)
let tip = null;
function ensureTip() {
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "skadi-charts-tooltip brief-tip";
    tip.style.position = "fixed";
    tip.hidden = true;
    document.body.appendChild(tip);
  }
  return tip;
}
function showTip(html, ev) {
  const t = ensureTip();
  t.innerHTML = html;
  t.hidden = false;
  const r = t.getBoundingClientRect();
  const x = ev.clientX + 14 + r.width > innerWidth - 8 ? ev.clientX - r.width - 14 : ev.clientX + 14;
  t.style.left = `${Math.max(8, x)}px`;
  t.style.top = `${Math.max(8, ev.clientY - r.height - 10)}px`;
}
export function hideTip() { if (tip) tip.hidden = true; }

// ------------------------------------------------------------------ scales
function niceStep(span, n) {
  const raw = span / Math.max(1, n);
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
/** axis numbers: 0, 500, 5k, 1.5m (DAEDALUS style, consistent along an axis) */
export function axisNum(v) {
  const a = Math.abs(v), sign = v < 0 ? "\u2212" : "";
  if (a === 0) return "0";
  if (a >= 1e6) return `${sign}${+(a / 1e6).toPrecision(3)}m`;
  if (a >= 1e3) return `${sign}${+(a / 1e3).toPrecision(3)}k`;
  return `${sign}${+a.toPrecision(3)}`;
}

/** a nice domain containing [lo, hi] and 0, with its ticks */
export function niceDomain(lo, hi, n = 4) {
  lo = Math.min(0, lo);
  hi = Math.max(0, hi);
  if (hi - lo <= 0) hi = lo + 1;
  const step = niceStep(hi - lo, n);
  const a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step;
  const ticks = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return { lo: a, hi: b, ticks };
}

// a path for a bar with rounded data end (radius r), anchored at the baseline y0
function barPath(x, w, y0, y1, r) {
  const h = Math.abs(y1 - y0);
  r = Math.max(0, Math.min(r, w / 2, h));
  if (y1 <= y0) { // upward
    return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  }
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

/**
 * Vertical bars, grouped (values may be negative; optional 95% intervals) or stacked (optionally to 100%).
 * spec: { categories: [label], series: [{name, label, color, values, lo?, hi?}], y: {lo, hi, format, ticks?},
 *         stacked, percent, hlines: [{y, label}], showLabel: (cat, i, bandWidth) => bool, tooltip: (i) => html,
 *         leftMargin, note (centred text, e.g. when there is no data) }
 */
export function barChart(host, spec) {
  host.innerHTML = "";
  const W = Math.max(host.clientWidth, 200), H = Math.max(host.clientHeight, 60);
  const cats = spec.categories, ser = spec.series;
  const fmt = spec.y?.format ?? axisNum;
  let lo = spec.y?.lo, hi = spec.y?.hi, ticks = spec.y?.ticks;
  if (spec.percent) {
    lo = 0; hi = 1; ticks = [0, 0.2, 0.4, 0.6, 0.8, 1];
  } else if (lo == null || hi == null || !ticks) {
    const vals = ser.flatMap((s) => s.values.map((v, i) => [v, s.lo?.[i], s.hi?.[i]]).flat()).filter((v) => v != null && Number.isFinite(v));
    const d = niceDomain(Math.min(0, ...vals), Math.max(0, ...vals), 4);
    ({ lo, hi, ticks } = d);
  }
  const hl = spec.hlines ?? [];
  const m = { l: spec.leftMargin ?? 48, r: hl.some((h) => h.label) ? 34 : 8, t: 10, b: 24 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const y = (v) => m.t + ph - ((v - lo) / (hi - lo)) * ph;
  const svg = el("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true", class: "brief-svg" }, host);
  const grid = el("g", {}, svg);
  ticks.forEach((t) => {
    el("line", { x1: m.l, x2: m.l + pw, y1: y(t), y2: y(t), stroke: css("--chart-grid") }, grid);
    text(grid, { x: m.l - 6, y: y(t) + 4, "text-anchor": "end" }, fmt(t));
  });
  const n = cats.length, band = pw / n;
  const groups = spec.stacked ? 1 : ser.length;
  const inner = Math.min(band * (groups > 1 ? 0.8 : 0.74), groups * 44);
  const bw = inner / groups;
  const gap = bw > 6 ? 1.5 : 0.5;
  const bars = el("g", {}, svg);
  const ink = css("--chart-ink");
  cats.forEach((c, i) => {
    const x0 = m.l + i * band + (band - inner) / 2;
    if (spec.stacked) {
      const tot = spec.percent ? ser.reduce((a, s) => a + (s.values[i] ?? 0), 0) || 1 : 1;
      let acc = 0;
      ser.forEach((s, j) => {
        const v = (s.values[i] ?? 0) / tot;
        if (v > 0) {
          const yTop = y(acc + v), yBot = y(acc) - (j > 0 ? 1 : 0); // 1px surface gap between segments
          if (yBot - yTop > 0.2) el("rect", { x: x0 + gap / 2, y: yTop, width: Math.max(1, bw - gap), height: yBot - yTop, fill: css(s.color) }, bars);
        }
        acc += v;
      });
      const show = spec.showLabel ? spec.showLabel(c, i, band) : true;
      if (show) text(svg, { x: m.l + i * band + band / 2, y: m.t + ph + 16, "text-anchor": "middle" }, c);
      return;
    }
    ser.forEach((s, j) => {
      const v = s.values[i];
      const x = x0 + j * bw + gap / 2, w = Math.max(1, bw - gap);
      if (v != null && Number.isFinite(v) && v !== 0) {
        el("path", { d: barPath(x, w, y(0), y(v), bw > 10 ? 3 : 1), fill: css(s.color) }, bars);
      }
      const l = s.lo?.[i], h = s.hi?.[i];
      if (l != null && h != null) {
        const xm = x + w / 2, cap = Math.min(4, w / 3);
        el("line", { x1: xm, x2: xm, y1: y(l), y2: y(h), stroke: ink, "stroke-width": 1.2 }, bars);
        el("line", { x1: xm - cap, x2: xm + cap, y1: y(l), y2: y(l), stroke: ink, "stroke-width": 1.2 }, bars);
        el("line", { x1: xm - cap, x2: xm + cap, y1: y(h), y2: y(h), stroke: ink, "stroke-width": 1.2 }, bars);
      }
    });
    const show = spec.showLabel ? spec.showLabel(c, i, band) : true;
    if (show) text(svg, { x: m.l + i * band + band / 2, y: m.t + ph + 16, "text-anchor": "middle" }, c);
  });
  // baseline (zero)
  el("line", { x1: m.l, x2: m.l + pw, y1: y(0), y2: y(0), stroke: css("--chart-axis"), "stroke-width": lo < 0 ? 1.2 : 1 }, svg);
  const thr = css("--chart-threshold");
  hl.forEach((h) => {
    if (h.y < lo || h.y > hi) return;
    el("line", { x1: m.l, x2: m.l + pw + 2, y1: y(h.y), y2: y(h.y), stroke: thr, "stroke-width": 1.5, "stroke-dasharray": "4 3" }, svg);
    if (h.label) text(svg, { x: m.l + pw + 5, y: y(h.y) + 4, class: "annot-text" }, h.label);
  });
  if (spec.note) {
    text(svg, { x: m.l + pw / 2, y: m.t + ph / 2, "text-anchor": "middle", class: "annot-text" }, spec.note);
  }
  if (spec.tooltip) {
    const hits = el("g", {}, svg);
    cats.forEach((c, i) => {
      const r = el("rect", { x: m.l + i * band, y: m.t, width: band, height: ph, fill: "transparent" }, hits);
      r.addEventListener("mousemove", (ev) => {
        r.setAttribute("fill", css("--chart-band-neutral"));
        showTip(spec.tooltip(i), ev);
      });
      r.addEventListener("mouseleave", () => { r.setAttribute("fill", "transparent"); hideTip(); });
    });
  }
}

/**
 * Dot strip: one row per group (disease), one dot per setting on a shared x axis; one setting highlighted with its
 * 95% interval and a label.
 * spec: { rows: [{id, label, color, points: [{iso, name, v}], sel: {v, lo, hi, label}}], x: {max, format},
 *         tooltip: (row, point) => html, labelWidth }
 */
export function rankStrip(host, spec) {
  host.innerHTML = "";
  const W = Math.max(host.clientWidth, 260);
  const narrow = W < 520;
  const paper = document.documentElement.classList.contains("brief-print"); // tighter rows when printing
  const rowH = narrow ? 58 : paper ? 34 : 46;
  const m = { l: narrow ? 8 : spec.labelWidth ?? (paper ? 80 : 104), r: 18, t: narrow ? 6 : paper ? 10 : 12, b: paper ? 20 : 26 };
  const H = m.t + rowH * spec.rows.length + m.b;
  host.style.height = `${H}px`;
  const pw = W - m.l - m.r;
  const { hi, ticks } = niceDomain(0, spec.x.max, narrow ? 3 : 5);
  const x = (v) => m.l + (Math.max(0, v) / hi) * pw;
  const fmt = spec.x.format ?? ((v) => `${v}`);
  const svg = el("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true", class: "brief-svg" }, host);
  const plotTop = m.t, plotBottom = m.t + rowH * spec.rows.length;
  ticks.forEach((t) => {
    el("line", { x1: x(t), x2: x(t), y1: plotTop, y2: plotBottom, stroke: css("--chart-grid") }, svg);
    text(svg, { x: x(t), y: plotBottom + (paper ? 13 : 16), "text-anchor": t === 0 ? "start" : "middle" }, fmt(t));
  });
  const muted = css("--text-muted"), surface = css("--chart-surface"), ink = css("--chart-ink");
  spec.rows.forEach((row, k) => {
    const top = m.t + k * rowH;
    const cy = narrow ? top + rowH - 18 : top + rowH / 2;
    if (k > 0) el("line", { x1: narrow ? m.l : 0, x2: m.l + pw, y1: top, y2: top, stroke: css("--chart-grid"), "stroke-dasharray": "2 3" }, svg);
    if (narrow) text(svg, { x: m.l, y: top + 15, class: "strip-label" }, row.label);
    else text(svg, { x: 0, y: cy + 4, class: "strip-label" }, row.label);
    el("line", { x1: m.l, x2: m.l + pw, y1: cy, y2: cy, stroke: css("--chart-axis") }, svg);
    const g = el("g", {}, svg);
    row.points.forEach((p) => {
      const c = el("circle", { cx: x(p.v), cy, r: 4.5, fill: surface, stroke: muted, "stroke-width": 1.3 }, g);
      if (spec.tooltip) {
        c.addEventListener("mousemove", (ev) => showTip(spec.tooltip(row, p), ev));
        c.addEventListener("mouseleave", hideTip);
      }
    });
    // name the highest setting when it is not this one and there is room (there are no tooltips on paper)
    const best = row.points.reduce((a, p) => (!a || p.v > a.v ? p : a), null);
    if (best && row.sel && best.v > row.sel.v && x(best.v) - x(row.sel.hi ?? row.sel.v) > (narrow ? 90 : 70)) {
      text(svg, { x: x(best.v), y: cy - 9, "text-anchor": x(best.v) > m.l + pw - 40 ? "end" : "middle", class: "strip-top" }, best.name);
    }
    if (row.sel) {
      const s = row.sel, color = css(row.color);
      if (s.lo != null && s.hi != null) {
        el("line", { x1: x(s.lo), x2: x(s.hi), y1: cy, y2: cy, stroke: color, "stroke-width": 3, "stroke-linecap": "round" }, svg);
      }
      const c = el("circle", { cx: x(s.v), cy, r: 7, fill: color, stroke: surface, "stroke-width": 2 }, svg);
      if (spec.tooltip) {
        c.addEventListener("mousemove", (ev) => showTip(spec.tooltip(row, s), ev));
        c.addEventListener("mouseleave", hideTip);
      }
      if (s.label) {
        const right = x(s.v) > m.l + pw * 0.62;
        const lx = narrow ? (right ? x(s.v) - 10 : x(s.v) + 10) : right ? x(s.v) - 12 : x(s.v) + 12;
        const ly = narrow ? top + 15 : cy - 9;
        text(svg, { x: narrow ? (right ? lx : Math.max(lx, m.l + 80)) : lx, y: ly, "text-anchor": right ? "end" : "start", class: "strip-sel", fill: ink }, s.label);
      }
    }
  });
}
