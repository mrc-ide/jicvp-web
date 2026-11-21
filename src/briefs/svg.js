// Small SVG charts for the country briefs that src/charts.js does not cover: bars with 95% ranges and sparse category
// labels (infections by age, immunity by age, reported cases), and rows on shared horizontal scales (one setting among
// all modelled settings; two scenarios side by side). Same tokens and tooltip element as src/charts.js; colours are
// read at draw time, so the page redraws them on theme change and before printing.
import { css } from "../charts.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
};
const text = (parent, attrs, s) => { const t = el("text", attrs, parent); t.textContent = s; return t; };
const paper = () => document.documentElement.classList.contains("brief-print");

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
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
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
 * Vertical bars, grouped (values may be negative; optional 95% ranges drawn as whiskers) or stacked (optionally to
 * 100%). Bars are at most 24px wide, with a rounded data end; stacked segments are separated by a 2px gap.
 * spec: { categories: [label], series: [{name, label, color, opacity?, values, lo?, hi?}], y: {lo, hi, format, ticks?},
 *         x: {label}, stacked, percent, hlines: [{y, label}], showLabel: (cat, i, bandWidth) => bool,
 *         tooltip: (i) => html, leftMargin, note (centred text, e.g. when there is no data) }
 */
export function barChart(host, spec) {
  host.innerHTML = "";
  const W = Math.max(host.clientWidth, 200), H = Math.max(host.clientHeight, 48);
  const cats = spec.categories, ser = spec.series;
  const fmt = spec.y?.format ?? axisNum;
  let lo = spec.y?.lo, hi = spec.y?.hi, ticks = spec.y?.ticks;
  if (spec.percent) {
    lo = 0; hi = 1; ticks = [0, 0.25, 0.5, 0.75, 1];
  } else if (lo == null || hi == null || !ticks) {
    const vals = ser.flatMap((s) => s.values.map((v, i) => [v, s.lo?.[i], s.hi?.[i]]).flat()).filter((v) => v != null && Number.isFinite(v));
    const d = niceDomain(Math.min(0, ...vals), Math.max(0, ...vals), 4);
    ({ lo, hi, ticks } = d);
  }
  const hl = spec.hlines ?? [];
  const small = paper();
  const m = { l: spec.leftMargin ?? 48, r: hl.some((h) => h.label) ? 34 : 8, t: 10, b: spec.x?.label ? (small ? 30 : 40) : 24 };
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
  const inner = Math.min(band * (groups > 1 ? 0.8 : 0.74), groups * 24);
  const bw = inner / groups;
  const gap = bw > 6 ? 2 : 0.5;
  const bars = el("g", {}, svg);
  const ink = css("--chart-ink");
  const whiskers = el("g", {}, svg);
  cats.forEach((c, i) => {
    const x0 = m.l + i * band + (band - inner) / 2;
    const show = spec.showLabel ? spec.showLabel(c, i, band) : true;
    if (show) text(svg, { x: m.l + i * band + band / 2, y: m.t + ph + (small ? 13 : 16), "text-anchor": "middle" }, c);
    if (spec.stacked) {
      const tot = spec.percent ? ser.reduce((a, s) => a + (s.values[i] ?? 0), 0) || 1 : 1;
      let acc = 0;
      ser.forEach((s, j) => {
        const v = (s.values[i] ?? 0) / tot;
        if (v > 0) {
          const sep = j > 0 && acc > 0 ? Math.min(2, (y(acc) - y(acc + v)) / 2) : 0; // 2px surface gap between segments
          const yTop = y(acc + v), yBot = y(acc) - sep;
          if (yBot - yTop > 0.2) el("rect", { x: x0, y: yTop, width: Math.max(1, bw), height: yBot - yTop, fill: css(s.color), "fill-opacity": s.opacity }, bars);
        }
        acc += v;
      });
      return;
    }
    ser.forEach((s, j) => {
      const v = s.values[i];
      const x = x0 + j * bw + gap / 2, w = Math.max(1, bw - gap);
      if (v != null && Number.isFinite(v) && v !== 0) {
        el("path", { d: barPath(x, w, y(0), y(v), bw > 10 ? 4 : 1.5), fill: css(s.color), "fill-opacity": s.opacity }, bars);
      }
      const l = s.lo?.[i], h = s.hi?.[i];
      if (l != null && h != null && h > l) {
        const xm = x + w / 2, cap = Math.min(3.5, w / 3);
        el("line", { x1: xm, x2: xm, y1: y(l), y2: y(h), stroke: ink, "stroke-width": 1.2 }, whiskers);
        el("line", { x1: xm - cap, x2: xm + cap, y1: y(l), y2: y(l), stroke: ink, "stroke-width": 1.2 }, whiskers);
        el("line", { x1: xm - cap, x2: xm + cap, y1: y(h), y2: y(h), stroke: ink, "stroke-width": 1.2 }, whiskers);
      }
    });
  });
  // baseline (zero)
  el("line", { x1: m.l, x2: m.l + pw, y1: y(0), y2: y(0), stroke: css("--chart-axis"), "stroke-width": lo < 0 ? 1.2 : 1 }, svg);
  if (spec.x?.label) text(svg, { x: m.l + pw / 2, y: H - 3, "text-anchor": "middle", class: "axis-title" }, spec.x.label);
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
 * Rows on shared horizontal scales: one row per item (a setting, a scenario) and one or two panels side by side.
 * A panel is either "interval" (thin line: 95% of runs; thick bar: half of runs; dot: the middle run) or "pair" (two
 * dots joined by a line, e.g. maintained and stopped). One row can be selected: it is drawn in colour with a bold
 * label and a band behind it, and the others are muted (emphasis, not a rainbow).
 * spec: { rows: [{ id, label, sel?, color?, v: { [panel.key]: {lo, q1?, med, q3?, hi} | {a, b} } }],
 *         panels: [{ key, title, kind, x: {lo, hi, ticks, format, log}, vline: {x, label}, color, pairColors: [a, b],
 *                    weight (share of the width), tooltip: (row) => html }],
 *         labelWidth, rowHeight, emphasis (mute rows that are not selected) }
 */
export function rowsChart(host, spec) {
  host.innerHTML = "";
  const W = Math.max(host.clientWidth, 240);
  const narrow = W < 520, small = paper();
  const rows = spec.rows, panels = spec.panels;
  const rowH = spec.rowHeight ?? (small ? 13.5 : narrow ? 24 : 23);
  const titled = panels.some((p) => p.title);
  const longest = Math.max(...rows.map((r) => r.label.length));
  const labelW = spec.labelWidth ?? Math.min(narrow ? 108 : 150, Math.round(longest * (small ? 5.2 : 6.6)) + 14);
  const gapX = panels.length > 1 ? (narrow ? 16 : 28) : 0;
  const m = { l: labelW, r: 14, t: titled ? (small ? 16 : 22) : 6, b: small ? 18 : 22 };
  const H = m.t + rowH * rows.length + m.b;
  host.style.height = `${H}px`;
  const svg = el("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true", class: "brief-svg" }, host);
  const totalW = W - m.l - m.r - gapX * (panels.length - 1);
  const weights = panels.map((p) => p.weight ?? 1), wsum = weights.reduce((a, b) => a + b, 0);
  const top = m.t, bottom = m.t + rowH * rows.length;
  const surface = css("--chart-surface"), muted = css("--chart-crosshair"), grid = css("--chart-grid");
  // band behind the selected row, and row labels
  rows.forEach((r, k) => {
    const cy = top + k * rowH + rowH / 2;
    if (r.sel) el("rect", { x: 0, y: top + k * rowH, width: W, height: rowH, fill: css("--chart-band-neutral"), rx: 3 }, svg);
    text(svg, { x: 4, y: cy + 4, class: r.sel ? "row-label is-sel" : "row-label" }, r.label);
  });
  let px = m.l;
  panels.forEach((p, j) => {
    const pw = (totalW * weights[j]) / wsum;
    const x0 = px;
    px += pw + gapX;
    const { lo, hi } = p.x;
    const tr = p.x.log ? Math.log : (v) => v;
    const x = (v) => x0 + ((tr(Math.min(hi, Math.max(lo, v))) - tr(lo)) / (tr(hi) - tr(lo))) * pw;
    const fmt = p.x.format ?? ((v) => `${v}`);
    const g = el("g", {}, svg);
    if (p.title) text(g, { x: x0, y: small ? 9 : 12, class: "panel-title" }, p.title);
    p.x.ticks.forEach((t, i) => {
      el("line", { x1: x(t), x2: x(t), y1: top, y2: bottom, stroke: grid }, g);
      const last = i === p.x.ticks.length - 1;
      text(g, { x: x(t), y: bottom + (small ? 12 : 15), "text-anchor": i === 0 ? "start" : last && j === panels.length - 1 ? "end" : "middle" }, fmt(t));
    });
    if (p.vline && p.vline.x >= lo && p.vline.x <= hi) {
      el("line", { x1: x(p.vline.x), x2: x(p.vline.x), y1: top - 3, y2: bottom, stroke: css("--chart-threshold"), "stroke-width": 1.5, "stroke-dasharray": "4 3" }, g);
      if (p.vline.label) text(g, { x: x(p.vline.x) + 5, y: small ? 9 : 12, class: "annot-text" }, p.vline.label);
    }
    rows.forEach((r, k) => {
      const v = r.v?.[p.key];
      const cy = top + k * rowH + rowH / 2;
      const dim = spec.emphasis && !r.sel;
      if (v && p.kind === "pair") {
        const [ca, cb] = p.pairColors.map((c) => css(c));
        const op = dim ? 0.5 : 1;
        if (Math.abs(x(v.b) - x(v.a)) > 1) el("line", { x1: x(v.a), x2: x(v.b), y1: cy, y2: cy, stroke: muted, "stroke-width": r.sel ? 2 : 1.5, opacity: op }, g);
        const ra = r.sel ? 5 : 4;
        el("circle", { cx: x(v.a), cy, r: ra, fill: ca, stroke: surface, "stroke-width": 2, opacity: op }, g);
        el("circle", { cx: x(v.b), cy, r: ra, fill: cb, stroke: surface, "stroke-width": 2, opacity: op }, g);
      } else if (v) {
        const color = dim ? muted : css(r.color ?? p.color);
        el("line", { x1: x(v.lo), x2: x(v.hi), y1: cy, y2: cy, stroke: color, "stroke-width": r.sel || !spec.emphasis ? 2 : 1.5, "stroke-linecap": "round" }, g);
        if (v.q1 != null && v.q3 != null) {
          const hgt = r.sel || !spec.emphasis ? 7 : 5;
          el("rect", { x: x(v.q1), y: cy - hgt / 2, width: Math.max(1, x(v.q3) - x(v.q1)), height: hgt, rx: hgt / 2, fill: color }, g);
        }
        el("circle", { cx: x(v.med), cy, r: r.sel || !spec.emphasis ? 5 : 4, fill: color, stroke: surface, "stroke-width": 2 }, g);
      }
      if (p.tooltip && v) {
        const hit = el("rect", { x: x0 - 4, y: top + k * rowH, width: pw + 8, height: rowH, fill: "transparent" }, g);
        hit.addEventListener("mousemove", (ev) => showTip(p.tooltip(r), ev));
        hit.addEventListener("mouseleave", hideTip);
      }
    });
  });
}
