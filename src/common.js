// Shared page helpers: theme, header, data loading, formatting, URL state, downloads. No framework.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const BASE = new URL(".", document.baseURI).href;
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ------------------------------------------------------------------ data
const jsonCache = new Map();
export function getJSON(path) {
  if (!jsonCache.has(path)) {
    jsonCache.set(path, fetch(BASE + path).then((r) => {
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      return r.json();
    }).catch((e) => { jsonCache.delete(path); throw e; }));
  }
  return jsonCache.get(path);
}
export const loadMeta = () => getJSON("data/meta.json");
export const loadCountry = (iso) => getJSON(`data/precomputed/${iso}.json`);
export const loadContext = (iso) => getJSON(`data/context/${iso}.json`);
export const loadOverview = () => getJSON("data/precomputed/overview.json");

export const DISEASE_COLOR = { measles: "--cat-1", diphtheria: "--cat-2", pertussis: "--cat-3" };
export const SCENARIO = {
  keep: { label: "Pre-crisis vaccination maintained", short: "Maintained", color: "--sc-baseline", ribbon: "--sc-baseline-ribbon" },
  half: { label: "Routine vaccination at half its pre-crisis level", short: "Halved", color: "--sc-custom", ribbon: "--sc-custom-ribbon", dash: "6 4" },
  stop: { label: "Routine immunisation stopped", short: "Stopped", color: "--sc-disruption", ribbon: "--sc-disruption-ribbon" },
  campaign: { label: "With a catch-up campaign", short: "Campaign", color: "--sc-campaign", ribbon: "--sc-campaign-ribbon" },
};
export const AGE_GROUPS = ["0–4", "5–9", "10–14", "15–19", "20–24", "25–29", "30–34", "35–39", "40–44", "45–49", "50–54", "55–59", "60–64", "65–69", "70–74", "75–79", "80+"];

// ------------------------------------------------------------------ formatting
const nf = (o) => new Intl.NumberFormat("en-GB", o);
export const MINUS = "−";
/** Round for display: 3 significant figures from 1,000 up, whole numbers from 10, one decimal below. */
export function nice(v, dp) {
  if (v == null || Number.isNaN(v)) return "–";
  if (dp != null && Math.abs(v) < 10) return (v < 0 ? MINUS : "") + Math.abs(v).toFixed(dp);
  const a = Math.abs(v);
  let r;
  if (a >= 1000) { const p = 10 ** (Math.floor(Math.log10(a)) - 2); r = Math.round(a / p) * p; } else if (a >= 10) r = Math.round(a); else r = Math.round(a * 10) / 10;
  const s = nf({ maximumFractionDigits: a < 10 ? 1 : 0, minimumFractionDigits: a < 10 && r % 1 ? 1 : 0 }).format(r);
  return (v < 0 && r !== 0 ? MINUS : "") + s;
}
/** Compact: 1.2k, 3.4m, 5.6bn (DAEDALUS style) */
export function compact(v, sig = 3) {
  if (v == null || Number.isNaN(v)) return "–";
  const a = Math.abs(v), sign = v < 0 ? MINUS : "";
  const f = (x, u) => sign + (+x.toPrecision(sig)).toLocaleString("en-GB") + u;
  if (a >= 1e9) return f(a / 1e9, "bn");
  if (a >= 1e6) return f(a / 1e6, "m");
  if (a >= 1e4) return f(a / 1e3, "k");
  return sign + nice(a);
}
export const int = (v) => (v == null || Number.isNaN(v) ? "–" : nf({ maximumFractionDigits: 0 }).format(Math.round(v)).replace("-", MINUS));
export const pct = (v, dp = 0) => (v == null || Number.isNaN(v) ? "–" : `${(100 * v).toFixed(dp)}%`.replace("-", MINUS));
export const signed = (v, f = compact) => (v == null ? "–" : (v > 0 ? "+" : "") + f(v));
export const interval = (q, f = compact) => (q ? `95% interval ${f(q.lo)} to ${f(q.hi)}` : "");
export const months = (days) => days / (365 / 12);
export function duration(days) {
  if (days == null) return "–";
  if (days < 60) return `${Math.round(days)} days`;
  const m = days / (365 / 12);
  return m < 24 ? `${Math.round(m)} months` : `${(m / 12).toFixed(1)} years`;
}
export const axisMonths = (v) => (Math.abs(v - Math.round(v)) > 1e-6 ? "" : v % 12 === 0 ? (v === 0 ? "0" : `${v / 12} y`) : `${v}`);

// ------------------------------------------------------------------ page chrome
export const redrawers = [];
export function onRedraw(fn) { redrawers.push(fn); }
function redrawAll() { redrawers.forEach((f) => { try { f(); } catch (e) { console.error(e); } }); }

export function setupTheme() {
  const btn = $("#theme-toggle");
  const sys = matchMedia("(prefers-color-scheme: dark)");
  const stored = (() => { try { return localStorage.getItem("jicvp-theme"); } catch { return null; } })();
  const apply = (t) => {
    if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
    const dark = (t ?? (sys.matches ? "dark" : "light")) === "dark";
    if (btn) {
      btn.setAttribute("aria-pressed", String(dark));
      btn.querySelector(".label").textContent = dark ? "Light" : "Dark";
      btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    }
  };
  apply(stored);
  btn?.addEventListener("click", () => {
    const dark = btn.getAttribute("aria-pressed") === "true";
    const t = dark ? "light" : "dark";
    try { localStorage.setItem("jicvp-theme", t); } catch { /* private mode */ }
    apply(t);
  });
  sys.addEventListener("change", () => { if (!document.documentElement.dataset.theme) { apply(null); redrawAll(); } });
  // redraw charts whenever the theme attribute changes, whoever changes it (toggle, print, tests)
  new MutationObserver(() => requestAnimationFrame(redrawAll)).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}

export function setupHeader(page) {
  $$(`.site-nav a`).forEach((a) => { if (a.dataset.nav === page) a.setAttribute("aria-current", "page"); });
  const h = $("#site-header");
  const on = () => h?.classList.toggle("is-scrolled", scrollY > 4);
  addEventListener("scroll", on, { passive: true });
  on();
}

export function initPage(page) {
  setupTheme();
  setupHeader(page);
}

/** run fn once when el comes near the viewport */
export function whenVisible(el, fn, margin = "300px") {
  if (!("IntersectionObserver" in window)) return fn();
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); fn(); }
  }, { rootMargin: margin });
  io.observe(el);
}

/** fill <x data-fact="key"> elements */
export function setFact(key, text) { $$(`[data-fact="${key}"]`).forEach((el) => (el.textContent = text)); }

// ------------------------------------------------------------------ URL state and downloads
export function readParams() { return new URLSearchParams(location.search); }
export function writeParams(obj, defaults = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    const s = Array.isArray(v) ? v.join(",") : String(v);
    const d = defaults[k] == null ? null : Array.isArray(defaults[k]) ? defaults[k].join(",") : String(defaults[k]);
    if (s !== d) p.set(k, s);
  }
  const q = p.toString();
  try { history.replaceState(null, "", `${location.pathname}${q ? `?${q}` : ""}${location.hash}`); } catch { /* file:// */ }
}
export async function copyLink(statusEl) {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    if (statusEl) statusEl.textContent = "Link copied.";
  } catch {
    if (statusEl) statusEl.textContent = url;
  }
}
const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function downloadCSV(filename, header, rows, comment) {
  const lines = [];
  if (comment) lines.push(`# ${comment.replace(/\n/g, " ")}`);
  lines.push(header.map(csvCell).join(","));
  rows.forEach((r) => lines.push(r.map(csvCell).join(",")));
  const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** a <select> of countries */
export function countryOptions(meta, selected) {
  return [...meta.countries].sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `<option value="${c.iso}"${c.iso === selected ? " selected" : ""}>${esc(c.name)}</option>`).join("");
}
