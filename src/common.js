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
export const loadWorlds = () => getJSON("data/worlds.json");

export const DISEASE_COLOR = { measles: "--cat-1", diphtheria: "--cat-2", pertussis: "--cat-3" };
export const SCENARIO = {
  keep: { label: "Pre-crisis vaccination maintained", short: "Maintained", color: "--sc-baseline", ribbon: "--sc-baseline-ribbon" },
  half: { label: "Routine vaccination at half its pre-crisis level", short: "Halved", color: "--sc-custom", ribbon: "--sc-custom-ribbon", dash: "6 4" },
  stop: { label: "Routine immunisation stopped", short: "Stopped", color: "--sc-disruption", ribbon: "--sc-disruption-ribbon" },
  campaign: { label: "With a catch-up campaign", short: "Campaign", color: "--sc-campaign", ribbon: "--sc-campaign-ribbon" },
};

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
/** round half away from zero to dp decimals, immune to binary fractions (57.49999... from 0.575 rounds to 58): every
 *  share and percentage on the site goes through this one rule */
export const roundTo = (x, dp = 0) => { const f = 10 ** dp; return (Math.sign(x) * Math.round(Math.abs(x) * f + 1e-7)) / f; };
export const pct = (v, dp = 0) => (v == null || Number.isNaN(v) ? "–" : `${roundTo(100 * v, dp).toFixed(dp)}%`.replace("-", MINUS));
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

/** Theme. Pages, the briefs' print code and the tests set <html data-theme="light|dark"> (absent means light: the site
 *  looks like DAEDALUS unless the reader asks for dark). CoreUI's own switch is data-coreui-theme, which the theme's
 *  CSS and the dark tokens key on; this keeps it in step with data-theme, whoever changes it, and redraws the charts. */
export function setupTheme() {
  const root = document.documentElement;
  const btn = $("#theme-toggle");
  const sync = () => {
    const dark = root.dataset.theme === "dark";
    root.setAttribute("data-coreui-theme", dark ? "dark" : "light");
    if (btn) {
      btn.setAttribute("aria-pressed", String(dark));
      btn.querySelector(".label").textContent = dark ? "Light theme" : "Dark theme";
    }
  };
  sync();
  btn?.addEventListener("click", () => {
    const t = root.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("jicvp-theme", t); } catch { /* private mode */ }
    root.dataset.theme = t;
    sync();
  });
  // redraw charts whenever the theme attribute changes, whoever changes it (toggle, print, tests)
  new MutationObserver(() => { sync(); requestAnimationFrame(redrawAll); }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  // printing switches data-theme synchronously (src/pages/briefs.js); the observer above would run too late for the page image
  addEventListener("beforeprint", sync);
  addEventListener("afterprint", sync);
}

/** Header and icon rail, behaving as DAEDALUS's AppHeader and SideBar do with CoreUI's Vue components: the header
 *  gains a shadow once the page is scrolled; below CoreUI's lg breakpoint (992px) the rail is off-canvas and the
 *  header's menu button opens it over a backdrop. Also marks the current page in the rail and starts the tooltips. */
export function setupHeader(page) {
  $$(".sidebar-nav .nav-link[data-nav]").forEach((a) => {
    if (a.dataset.nav !== page) return;
    a.classList.add("active");
    a.setAttribute("aria-current", "page");
  });
  const h = $("#site-header");
  const onScroll = () => {
    h?.classList.toggle("shadow-sm", scrollY > 0);
    document.body.classList.toggle("is-scrolled", scrollY > 60); // fades the globe on pages that show it at full strength
  };
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // the globe is for large screens (as in DAEDALUS, which loads it from 992px): fetch it only there, then fade it in;
  // a page with data-globe="off" never fetches it
  const globe = $(".globe-backdrop");
  if (globe && document.body.dataset.globe !== "off") {
    const wide = matchMedia("(min-width: 992px)");
    const show = () => {
      const use = $("use[data-href]", globe);
      if (!wide.matches || !use || use.hasAttribute("href")) return;
      use.setAttribute("href", use.dataset.href);
      requestAnimationFrame(() => globe.classList.add("is-on"));
    };
    show();
    wide.addEventListener("change", show);
  }

  const rail = $("#sidebar"), toggle = $("#sidebar-toggle");
  if (rail && toggle) {
    const mobile = matchMedia("(max-width: 991.98px)");
    let backdrop = null;
    const settle = () => { rail.inert = mobile.matches && !rail.classList.contains("show"); };
    const close = () => {
      rail.classList.remove("show");
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-label", "Open the menu");
      backdrop?.remove();
      backdrop = null;
      settle();
    };
    const open = () => {
      rail.classList.add("show");
      toggle.setAttribute("aria-expanded", "true");
      toggle.setAttribute("aria-label", "Close the menu");
      backdrop = document.createElement("div");
      backdrop.className = "sidebar-backdrop fade show";
      backdrop.addEventListener("click", close);
      document.body.appendChild(backdrop);
      settle();
      rail.querySelector(".nav-link")?.focus({ preventScroll: true });
    };
    toggle.addEventListener("click", () => (rail.classList.contains("show") ? close() : open()));
    addEventListener("keydown", (e) => { if (e.key === "Escape" && rail.classList.contains("show")) { close(); toggle.focus(); } });
    mobile.addEventListener("change", close);
    settle();
  }
  setupTooltips();
}

/** Help tooltips, CoreUI's markup and classes (DAEDALUS TooltipHelp): any element with data-tip="text" shows it on
 *  hover, focus or tap, above the element (below if there is no room). One tooltip element, positioned in the
 *  viewport, so panels that scroll or clip do not cut it off. */
function setupTooltips() {
  let tip = null, owner = null;
  const hide = () => {
    if (!owner) return;
    owner.removeAttribute("aria-describedby");
    owner = null;
    tip.classList.remove("show");
    tip.hidden = true;
  };
  const show = (el) => {
    if (owner === el) return;
    hide();
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "jicvp-tooltip";
      tip.setAttribute("role", "tooltip");
      tip.innerHTML = '<div class="tooltip-arrow"></div><div class="tooltip-inner"></div>';
      document.body.appendChild(tip);
    }
    tip.lastElementChild.textContent = el.dataset.tip;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const gap = 7; // room for CoreUI's tooltip arrow
    const above = r.top > tip.offsetHeight + gap + 4;
    tip.className = `tooltip tooltip-fixed bs-tooltip-${above ? "top" : "bottom"} show`;
    const w = tip.offsetWidth, vw = document.documentElement.clientWidth;
    const left = Math.min(vw - w - 4, Math.max(4, r.left + r.width / 2 - w / 2));
    tip.style.left = `${left}px`;
    tip.style.top = `${above ? r.top - tip.offsetHeight - gap : r.bottom + gap}px`;
    tip.firstElementChild.style.left = `${Math.min(w - 20, Math.max(8, r.left + r.width / 2 - left - 6.4))}px`;
    owner = el;
    el.setAttribute("aria-describedby", tip.id);
  };
  const target = (e) => (e.target instanceof Element ? e.target.closest("[data-tip]") : null);
  document.addEventListener("pointerover", (e) => { const el = target(e); if (el) show(el); else if (owner && e.pointerType !== "touch") hide(); });
  document.addEventListener("focusin", (e) => { const el = target(e); if (el) show(el); else hide(); });
  document.addEventListener("focusout", hide);
  document.addEventListener("click", (e) => { const el = target(e); if (el) show(el); else hide(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
  addEventListener("scroll", hide, { passive: true, capture: true });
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
