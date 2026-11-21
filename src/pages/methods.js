// Methods and about page: table of contents with scroll-spy, the model diagrams, and tables and one chart rendered
// from the data the site ships (data/reconstruction.json, data/meta.json and the Skadi form assets), so they cannot
// drift from what the model uses. Sets window.__methodsReady once every table has rendered (or failed visibly).
import { $, $$, esc, getJSON, initPage, loadMeta, setFact, slug } from "../common.js";
import { diagramSVG, infectionTall, infectionWide, vaccinationTall, vaccinationWide } from "../methods/diagram.js";
import { attachHistoryHover, historyExtent, historySVG } from "../methods/history.js";
import { devDependencies as PINNED } from "../../package.json";

/* global __BUILD_INFO__ */
const BUILD = typeof __BUILD_INFO__ !== "undefined" ? __BUILD_INFO__ : null;
const loadRecon = () => getJSON("data/reconstruction.json");

initPage("methods");
buildToc();
drawDiagrams();
fillBuildInfo();
fillSiteUrl();
setupCopy();

liftCaptions();
Promise.allSettled([
  slot("today-measles", renderToday("measles", 1)),
  slot("today-diphtheria", renderToday("diphtheria", 2)),
  slot("today-pertussis", renderToday("pertussis", 3)),
  slot("history", renderHistory, wireHistory),
  slot("benchmark", renderBenchmark),
  slot("r0-weights", renderR0Weights),
  slot("accuracy", renderAccuracy),
  slot("disease-params", renderDiseaseParams),
  slot("vaccine-params", renderVaccineParams),
  slot("implemented", renderImplemented),
  fillFacts(),
]).then(() => {
  linkSources();
  liftCaptions();
  reanchor();
  window.__methodsReady = true;
  document.documentElement.dataset.methodsReady = "true";
});

// ------------------------------------------------------------------ contents and scroll-spy
function buildToc() {
  const sections = $$("#mx-body > section[id]");
  const items = sections.map((s) => {
    const h = $("h2", s);
    return `<li><a href="#${s.id}" data-toc="${s.id}">${h.innerHTML}</a></li>`;
  }).join("");
  for (const sel of ["#mx-toc", "#mx-toc-inline"]) {
    const el = $(sel);
    $("ol", el).innerHTML = items;
    el.hidden = false;
  }
  $("#mx-toc-inline").addEventListener("click", (e) => {
    if (e.target.closest("a")) e.currentTarget.open = false;
  });

  const links = $$("#mx-toc a[data-toc]");
  let current = null;
  const setActive = (id) => {
    if (id === current) return;
    current = id;
    links.forEach((a) => {
      const on = a.dataset.toc === id;
      a.classList.toggle("is-active", on);
      if (on) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
    });
  };
  let queued = false;
  const update = () => {
    queued = false;
    const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 70;
    const line = Math.max(header + 120, innerHeight * 0.3);
    let id = sections[0]?.id;
    for (const s of sections) {
      if (s.getBoundingClientRect().top <= line) id = s.id; else break;
    }
    // at the very bottom, the last sections cannot reach the line: highlight the last one
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) id = sections[sections.length - 1].id;
    setActive(id);
  };
  addEventListener("scroll", () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
  addEventListener("resize", update, { passive: true });
  update();
}

// Tables render after the browser has jumped to a #fragment (e.g. methods.html#limitations from the header notice),
// pushing the target down: jump again once they are in, unless the reader has scrolled since.
const landing = { hash: location.hash, y: scrollY, moved: false };
addEventListener("wheel", () => (landing.moved = true), { passive: true, once: true });
addEventListener("touchmove", () => (landing.moved = true), { passive: true, once: true });
addEventListener("keydown", () => (landing.moved = true), { once: true });
function reanchor() {
  if (!landing.hash || landing.moved || location.hash !== landing.hash) return;
  let el = null;
  try { el = document.querySelector(decodeURIComponent(landing.hash)); } catch { return; }
  if (el) el.scrollIntoView({ block: "start", behavior: "instant" });
}

// ------------------------------------------------------------------ diagrams
function drawDiagrams() {
  const pairs = { infection: [infectionWide, infectionTall], vaccination: [vaccinationWide, vaccinationTall] };
  $$("[data-diagram]").forEach((el) => {
    const [wide, tall] = pairs[el.dataset.diagram];
    el.innerHTML = diagramSVG(wide, "mx-svg-wide") + diagramSVG(tall, "mx-svg-tall");
  });
}

// ------------------------------------------------------------------ build stamps, citation URL, copy buttons
function fillBuildInfo() {
  const v = BUILD?.validation, w = BUILD?.validation_wasm;
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
  const line = (x) => `${cap(x.summary) || (x.pass ? "Passed" : "Did not pass")}${x.date ? ` (${x.date})` : ""}.`;
  const speed = w?.speedup_over_javascript ? ` In that test the WebAssembly model ran ${w.speedup_over_javascript} times as fast as the JavaScript model.` : "";
  const parts = [];
  if (v) parts.push(`JavaScript model: ${line(v)}`);
  if (w) parts.push(`WebAssembly model: ${line(w)}${speed}`);
  const text = parts.length ? parts.join(" ") : "Validation results are stamped at build time; this build has none.";
  $$("[data-build=validation]").forEach((el) => (el.textContent = text));
  const stamp = $("#mx-validation-stamp");
  if (stamp) {
    const pass = [v, w].filter(Boolean).every((x) => x.pass);
    const none = "Validation results are stamped at build time; this build was not stamped with any.";
    stamp.innerHTML = parts.length
      ? `<strong>This build ${pass ? "passed" : "did not pass"} validation.</strong> ${esc(text)}${w ? "" : " The WebAssembly check was not stamped into this build."}`
      : none;
    stamp.classList.toggle("mx-stamp-fail", parts.length > 0 && !pass);
  }
  const pc = BUILD?.precomputed;
  if (pc) {
    $$("[data-build=precomputed]").forEach((el) => {
      el.textContent = `${pc.runs} runs per scenario, ${pc.years} years${pc.generated ? `, generated ${pc.generated}` : ""}`;
    });
  }
  if (BUILD?.repository && BUILD?.sha) {
    const el = $("#mx-site-sha");
    if (el) el.innerHTML = `<a href="https://github.com/${esc(BUILD.repository)}/commit/${esc(BUILD.sha)}">${esc(BUILD.short_sha ?? BUILD.sha.slice(0, 7))}</a>`;
  }
  // build tools pinned in package.json (exact versions)
  $$("[data-pkg]").forEach((el) => { if (PINNED?.[el.dataset.pkg]) el.textContent = PINNED[el.dataset.pkg]; });
}

function fillSiteUrl() {
  if (!/^https?:$/.test(location.protocol)) return;
  const url = new URL(".", location.href).href;
  const accessed = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  $$(".mx-site-url").forEach((el) => (el.textContent = `${url} (accessed ${accessed})`));
  $$(".mx-site-url-bare").forEach((el) => (el.textContent = url));
}

function setupCopy() {
  $$("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const text = $(`#${btn.dataset.copy}`)?.textContent ?? "";
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents($(`#${btn.dataset.copy}`));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        btn.textContent = "Selected";
      }
      setTimeout(() => (btn.textContent = "Copy"), 2000);
    });
  });
}

// ------------------------------------------------------------------ tables
// Wide tables scroll sideways on phones; show each caption above the scroller so it wraps to the screen, and keep
// the <caption> itself for assistive technology.
function liftCaptions() {
  // text-heavy tables stack into labelled blocks on phones (CSS); label each cell with its column heading
  $$("table.mx-stack").forEach((t) => {
    const heads = $$("thead th", t).map((th) => th.textContent.trim());
    $$("tbody tr", t).forEach((tr) => [...tr.children].forEach((c, i) => { if (c.tagName === "TD" && heads[i]) c.dataset.label = heads[i]; }));
  });
  $$(".mx-table-wrap").forEach((wrap) => {
    const table = $(":scope > table.mx-table", wrap);
    const cap = table && $(":scope > caption", table);
    if (!cap || cap.classList.contains("visually-hidden")) return;
    const scroller = document.createElement("div");
    scroller.className = "mx-scroll";
    scroller.tabIndex = 0;
    scroller.setAttribute("role", "region");
    scroller.setAttribute("aria-label", cap.textContent.replace(/\.\s.*$/, ""));
    const p = document.createElement("p");
    p.className = "mx-cap";
    p.setAttribute("aria-hidden", "true");
    p.innerHTML = cap.innerHTML;
    cap.classList.add("visually-hidden");
    table.before(p, scroller);
    scroller.append(table);
  });
}

async function slot(name, render, after) {
  const el = $(`[data-table="${name}"]`);
  if (!el) return;
  try {
    el.innerHTML = await render();
    after?.(el);
  } catch (e) {
    console.warn(`methods: ${name}`, e);
    el.innerHTML = `<p class="chart-error">This part of the page could not be loaded (${esc(e.message)}). Please reload the page.</p>`;
  }
}

const pct = (v, dp) => {
  if (v == null || Number.isNaN(v)) return "–";
  const x = 100 * v;
  const d = dp ?? (x === 0 ? 0 : Math.abs(x) < 0.1 ? 2 : Math.abs(x) < 1 ? 1 : Math.abs(x) < 10 && x % 1 ? 1 : 0);
  return `${x.toFixed(d)}%`;
};
const num = (v) => (v == null ? "–" : (+(+v).toPrecision(3)).toLocaleString("en-GB"));
const range = (lo, hi, f) => (lo == null || hi == null ? "" : `${f(lo)}–${f(hi)}`.replace(/%–/, "–"));
// reproduction numbers: two decimals below 2, one above (never more than three significant figures)
const rn = (v, ref = v) => (v == null || Number.isNaN(v) ? "–" : v.toFixed(ref < 2 ? 2 : 1));
// shares of the population: one decimal below 10%
const share = (v) => (v == null || Number.isNaN(v) ? "–" : `${(100 * v).toFixed(100 * v < 9.95 ? 1 : 0)}%`);
// small shares (reported cases / modelled infections): two significant figures, down to 0.01%
const small = (v) => {
  if (v == null || Number.isNaN(v)) return "–";
  const x = 100 * v;
  if (x >= 99.5) return "about 100%";
  if (x < 0.01) return "under 0.01%";
  return `${x >= 10 ? x.toFixed(0) : +x.toPrecision(2)}%`;
};
const list = (a) => (a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

const DISEASE_ORDER = ["measles", "diphtheria", "pertussis"];
const LABEL = { measles: "Measles", diphtheria: "Diphtheria", pertussis: "Pertussis" };
const DOSES = { measles: ["MCV1", "MCV2"], diphtheria: ["DTP1", "DTP2", "DTP3"], pertussis: ["DTP1", "DTP2", "DTP3"] };

// ------------------------------------------------------------------ immunity today: Shiny inputs against the reconstruction
const settingsOf = (meta, recon, disease) => [...meta.countries].sort((a, b) => a.name.localeCompare(b.name))
  .map((c) => ({ ...recon.settings[`${c.iso}_${disease}`], name: c.name })).filter((s) => s.reff);
// the implied reporting share means something only where the disease circulated in the ten years it is measured over
const reportingShown = (s) => !!s.implied_reporting && s.reported_per_year != null && s.last_circulating != null && s.last_circulating >= s.history.years[s.history.years.length - 10];
function circulating(s) {
  if (s.disease === "pertussis") return "Always (assumed)";
  if (s.circulating_now) return "Circulating";
  if (s.last_circulating == null || s.last_circulating < 1980) return "Not since reports began";
  return `Not since ${s.last_circulating}`;
}

function renderToday(disease, no) {
  return async () => {
    const [meta, recon] = await Promise.all([loadMeta(), loadRecon()]);
    const rows = settingsOf(meta, recon, disease);
    const two = (a, b) => `<span class="mx-val">${esc(a)}</span>${b ? `<span class="mx-rng">${esc(b)}</span>` : ""}`;
    const body = rows.map((s) => {
      const first = s.coverage[0], last = s.coverage[s.coverage.length - 1], names = DOSES[disease];
      const cov = `${names[0]} ${pct(first, 0)} · ${names[names.length - 1]} ${pct(last, 0)} (${s.coverage_year})`;
      const rep = reportingShown(s) ? two(small(s.implied_reporting.med), s.implied_reporting.lo < 1e-4 ? `up to ${small(s.implied_reporting.hi)}` : `${small(s.implied_reporting.lo)}–${small(s.implied_reporting.hi)}`.replace(/%–/, "–")) : `<span class="muted" title="Not shown: the disease has not circulated in the last ten years of the reconstruction, or no cases were reported">–</span>`;
      return `<tr><th scope="row">${esc(s.name)}<span class="mx-desc-line">${esc(cov)}</span></th>
        <td>${esc(circulating(s))}</td>
        <td class="num mx-old">${rn(s.shiny?.reff)}</td>
        <td class="num">${two(rn(s.reff.med), `${rn(s.reff.lo, s.reff.med)}–${rn(s.reff.hi, s.reff.med)}`)}</td>
        <td class="num">${pct(s.p_reff_above_1, 0)}</td>
        <td class="num mx-old">${share(s.shiny?.susc)}</td>
        <td class="num">${two(share(s.susc.med), range(s.susc.lo, s.susc.hi, share))}</td>
        <td class="num">${rep}</td></tr>`;
    }).join("");
    const exp = disease === "measles" ? "" : " (experimental)";
    const r0 = rows[0]?.shiny?.R0;
    return `<table class="mx-table mx-table-wide mx-today">
      <caption>Table ${no}. ${LABEL[disease]}${exp}: immunity at the start of every scenario, in the Shiny JICVP's inputs and in the site's reconstruction</caption>
      <thead>
        <tr class="mx-colgroups"><td colspan="2"></td><th scope="colgroup" colspan="3">Reproduction number today</th><th scope="colgroup" colspan="2">Effectively susceptible</th><td></td></tr>
        <tr><th scope="col">Setting<span class="mx-th-sub">latest reported coverage</span></th><th scope="col">Circulation<span class="mx-th-sub">in the reconstruction</span></th>
          <th scope="col" class="num">Shiny inputs</th><th scope="col" class="num">Reconstruction</th><th scope="col" class="num">Worlds above 1</th>
          <th scope="col" class="num">Shiny inputs</th><th scope="col" class="num">Reconstruction</th><th scope="col" class="num">Infections reported</th></tr>
      </thead>
      <tbody>${body}</tbody></table>
      <p class="mx-note">Reconstruction: the middle of ${rows[0]?.n_worlds ?? ""} worlds, with the range holding 95% of them by weight; “worlds above 1” is the share, by weight, in which the reproduction number today is above 1. Shiny inputs: a single value at R<sub>0</sub> = ${r0 ?? "the default"}, summarised with the same code. ${disease === "pertussis" ? "Pertussis transmission is assumed to be on in every year." : "“Not since 2001” means 2001 was the last year in which the reconstruction had transmission on (at least 2 reported cases per million people); “not since reports began” means no year of WHO reports reached that level."} “Infections reported” is reported cases as a share of modelled infections over the last ten years, left blank where the disease did not circulate in that period.</p>`;
  };
}

// ------------------------------------------------------------------ figure: modelled infections against reported cases
const HISTORY = [["GBR", "measles"], ["SDN", "measles"]];
let historyData = null;
async function renderHistory() {
  const [meta, recon] = await Promise.all([loadMeta(), loadRecon()]);
  const panels = HISTORY.map(([iso, d]) => {
    const s = recon.settings[`${iso}_${d}`], h = s.history;
    const name = meta.countries.find((c) => c.iso === iso)?.name ?? iso;
    const rep = h.reported.filter((v) => v != null);
    return {
      id: `hist-${iso.toLowerCase()}`, name, years: h.years, reported: h.reported, med: h.infections_med, lo: h.infections_lo, hi: h.infections_hi,
      reporting: reportingShown(s) ? s.implied_reporting : null,
      desc: `Reported cases range from ${num(Math.min(...rep))} to ${num(Math.max(...rep))} a year. Infections in the middle world of the model range from ${num(Math.min(...h.infections_med))} to ${num(Math.max(...h.infections_med))} a year.`,
    };
  });
  historyData = panels;
  const ext = historyExtent(panels);
  return `<div class="mx-hist-grid">${panels.map((p) => `<div class="mx-hist-panel">
      <p class="mx-hist-name"><strong>${esc(p.name)}</strong>${p.reporting ? ` <span>about ${esc(small(p.reporting.med))} of modelled infections reported, last ten years</span>` : ""}</p>
      ${historySVG(p, ext)}</div>`).join("")}</div>
    <p class="mx-hist-axis">People per year (logarithmic scale), by year</p>`;
}
function wireHistory(el) {
  const panels = historyData;
  $$(".mx-hist-svg", el).forEach((svg, k) => {
    const p = panels[k];
    attachHistoryHover(svg, (i) => `<p class="tip-head">${esc(p.name)}, ${p.years[i]}</p>` +
      `<p class="tip-row"><i style="background:var(--cat-1)"></i>Modelled infections, middle world<b>${num(p.med[i])}</b></p>` +
      `<p class="tip-row"><i style="background:var(--cat-1);opacity:.35"></i>95% of worlds<b>${num(p.lo[i])}–${num(p.hi[i])}</b></p>` +
      `<p class="tip-row"><i style="background:var(--chart-ink)"></i>Reported cases<b>${p.reported[i] == null ? "none reported" : num(p.reported[i])}</b></p>`);
  });
  const slotEl = $('[data-table="history-table"]');
  if (!slotEl) return;
  const head = panels.map((p) => `<th scope="col">${esc(p.name)}: reported cases</th><th scope="col">${esc(p.name)}: modelled infections, middle world (95% of worlds)</th>`).join("");
  const body = panels[0].years.map((yr, i) => `<tr><th scope="row">${yr}</th>${panels.map((p) => `<td>${p.reported[i] == null ? "–" : num(p.reported[i])}</td><td>${num(p.med[i])} (${num(p.lo[i])}–${num(p.hi[i])})</td>`).join("")}</tr>`).join("");
  slotEl.innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Data for Figure 3"><table class="data"><caption>Measles: WHO-reported cases and infections in the site's historical run, per year</caption><thead><tr><th scope="col">Year</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// ------------------------------------------------------------------ benchmark: UKHSA 2023 against the site's United Kingdom
async function renderBenchmark() {
  const recon = await loadRecon();
  const s = recon.settings.GBR_measles;
  const row = (src, r, susc, basis, cls = "") => `<tr${cls ? ` class="${cls}"` : ""}><th scope="row">${src}</th><td class="num">${r}</td><td class="num">${susc}</td><td>${basis}</td></tr>`;
  return `<table class="mx-table mx-table-wide mx-stack mx-bench">
    <caption>Table 4. Measles in the United Kingdom: UKHSA's 2023 risk assessment and this site</caption>
    <thead><tr><th scope="col">Source</th><th scope="col">Reproduction number</th><th scope="col">Susceptible</th><th scope="col">Basis</th></tr></thead>
    <tbody>
      ${row("UKHSA, England outside London", "0.48, 0.70 or 0.83", "2.5%, 3.2% or 3.6%", "Model from coverage by birth cohort, assuming that 50%, 25% or 10% of those recorded as unvaccinated are in fact vaccinated")}
      ${row("UKHSA, London", "0.92, 1.4 or 1.6", "4.0%, 5.5% or 6.4%", "The same, for London")}
      ${row("UKHSA, from outbreak sizes", "0.81 to 0.94", "–", "Sizes of clusters of cases in five periods from 2002 to 2018")}
      ${row("This site, United Kingdom", `${rn(s.reff.med)} <span class="mx-rng-inline">(range ${rn(s.reff.lo, s.reff.med)} to ${rn(s.reff.hi, s.reff.med)})</span>`, `${share(s.susc.med)} <span class="mx-rng-inline">(${range(s.susc.lo, s.susc.hi, share)})</span>`, `The site's reconstruction: ${s.n_worlds} worlds, the whole country as one population; effective susceptibility`, "mx-ours")}
      ${row("Shiny JICVP inputs, United Kingdom", rn(s.shiny?.reff), share(s.shiny?.susc), `PREVAIL 0.1.0's shipped inputs at R<sub>0</sub> = ${s.shiny?.R0 ?? 15}, summarised with the same code`)}
    </tbody></table>
    <p class="mx-note">UKHSA figures are from Appendix 3 of the risk assessment (Tables 1 and 3), rounded. Its measure of susceptibility and the site's effective susceptibility are defined differently and are not directly comparable.</p>`;
}

// ------------------------------------------------------------------ uncertainty: the worlds
async function renderR0Weights() {
  const [meta, recon] = await Promise.all([loadMeta(), loadRecon()]);
  const lit = (d) => meta.disease_parameters.find((r) => r.parameter === "R0" && r.disease.toLowerCase() === d);
  const nAcc = Object.keys(recon.method.accuracy_weights).length, seeds = recon.method.seeds;
  const body = DISEASE_ORDER.map((d) => {
    const w = recon.method.R0_weights[d], vals = Object.keys(w).map(Number).sort((a, b) => a - b);
    const tot = vals.reduce((a, v) => a + w[v], 0), l = lit(d);
    const cells = vals.map((v) => `<span class="mx-w"><b>${v}</b> ${Math.round((100 * w[v]) / tot)}%</span>`).join("");
    return `<tr><th scope="row">${LABEL[d]}${d === "measles" ? "" : `<span class="mx-desc-line">experimental</span>`}</th>
      <td>${l ? `${num(l.mean)} (${num(l.lower)}–${num(l.upper)})` : "–"}</td>
      <td><span class="mx-ws">${cells}</span></td>
      <td class="num">${vals.length} × ${nAcc} × ${seeds} = ${vals.length * nAcc * seeds}</td></tr>`;
  }).join("");
  return `<table class="mx-table mx-table-wide mx-stack">
    <caption>Table 5. R<sub>0</sub>: the values sampled and their weights</caption>
    <thead><tr><th scope="col">Disease</th><th scope="col">PREVAIL's table: central value (range)</th><th scope="col">Values sampled, with the share of runs that draw each</th><th scope="col">Worlds per setting</th></tr></thead>
    <tbody>${body}</tbody></table>
    <p class="mx-note">Worlds per setting: values of R<sub>0</sub> × values of coverage accuracy × random seeds. Shares are rounded. The values are the whole numbers within the table's range for which the site has histories; for pertussis they stop at 15.</p>`;
}

async function renderAccuracy() {
  const recon = await loadRecon();
  const w = recon.method.accuracy_weights, vals = Object.keys(w).map(Number).sort((a, b) => a - b);
  const tot = vals.reduce((a, v) => a + w[v], 0);
  const becomes = (c, a) => { const o = (a * c) / (1 - c); return pct(o / (1 + o), 0); };
  const reading = (a) => (a <= 0.5 ? "Coverage over-reported: about twice as many children missed where coverage is high"
    : a < 1 ? "Coverage somewhat over-reported"
    : a === 1 ? "Coverage as reported"
    : a < 2 ? "Coverage somewhat under-recorded"
    : "Coverage under-recorded: about half as many children missed where coverage is high (UKHSA's assumption for England)");
  const body = vals.map((a) => `<tr><th scope="row">× ${a}</th><td class="num">${Math.round((100 * w[a]) / tot)}%</td><td>${reading(a)}</td>
    <td class="num">${becomes(0.9, a)}</td><td class="num">${becomes(0.6, a)}</td></tr>`).join("");
  return `<table class="mx-table mx-table-wide mx-stack">
    <caption>Table 6. Coverage accuracy: the factors sampled and their weights</caption>
    <thead><tr><th scope="col">Odds of being vaccinated</th><th scope="col">Share of runs</th><th scope="col">Reading</th><th scope="col">A reported 90% becomes</th><th scope="col">A reported 60% becomes</th></tr></thead>
    <tbody>${body}</tbody></table>
    <p class="mx-note">The last two columns are the share of children vaccinated on leaving the age group in the model. Coverage is capped at 99% before the factor is applied.</p>`;
}

// ------------------------------------------------------------------ parameters
// how each published parameter enters the model in JICVP
const PARAM_INFO = {
  "incubation period": { name: "Incubation period", use: "Mean time from E to I" },
  "infectious period": { name: "Infectious period", use: "Mean time in I and Is" },
  R0: { name: "Basic reproduction number, R<sub>0</sub>", use: "Sampled over this range, in whole numbers (Table 5)" },
  "natural immunity waning period": { name: "Duration of immunity after infection", use: "Waning from R and Rc to S" },
  "proportion severe (hospitalized)": { name: "Proportion severe (hospitalised)", use: "Divided by 100 in the model; no effect on infections" },
  "cfr for standard cases": { name: "Case fatality ratio, non-severe", use: "Not used: deaths are not modelled" },
  "cfr for severe cases": { name: "Case fatality ratio, severe", use: "Not used: deaths are not modelled" },
  "proportion severe with complications": { name: "Severe cases with complications", use: "Not used (the severe proportion is used instead); no effect on infections" },
  "maternal protection (vaccine)": { name: "Maternal protection, vaccinated mother", use: "Scaled down in the model; negligible effect" },
  "maternal protection (infection)": { name: "Maternal protection, previously infected mother", use: "Scaled down in the model; negligible effect" },
  "age maternal protection ends": { name: "Age at which maternal protection ends", use: "Scales maternal protection" },
};

function fmtParam(r) {
  const unit = r.unit ?? "";
  if (/natural immunity/.test(r.parameter) && !r.mean) return { value: "Lifelong", range: "" };
  if (unit === "proportion") return { value: pct(r.mean), range: range(r.lower, r.upper, (x) => pct(x)) };
  const u = unit ? ` ${unit}` : "";
  return { value: `${num(r.mean)}${u}`, range: range(r.lower, r.upper, num) };
}

function sourceLinks(src) {
  return String(src ?? "").split(/;\s*/).filter(Boolean).map((s) => `<span class="mx-src" data-src="${esc(s)}">${esc(s)}</span>`).join("; ");
}

// turn source names into links to the reference list where one exists
function linkSources() {
  $$(".mx-src[data-src]").forEach((el) => {
    const id = `ref-${slug(el.dataset.src)}`;
    if (document.getElementById(id)) el.outerHTML = `<a class="mx-src" href="#${id}">${esc(el.dataset.src)}</a>`;
  });
}

async function renderDiseaseParams() {
  const meta = await loadMeta();
  const rows = meta.disease_parameters;
  const params = [...new Set(rows.map((r) => r.parameter))];
  const by = (p, d) => rows.find((r) => r.parameter === p && r.disease.toLowerCase() === d);
  const body = params.map((p) => {
    const info = PARAM_INFO[p] ?? { name: esc(p[0].toUpperCase() + p.slice(1)), use: "" };
    const desc = rows.find((r) => r.parameter === p)?.description;
    const cells = DISEASE_ORDER.map((d) => {
      const r = by(p, d);
      if (!r) return "<td>–</td>";
      const f = fmtParam(r);
      return `<td><span class="mx-val">${esc(f.value)}</span>${f.range ? `<span class="mx-rng">${esc(f.range)}</span>` : ""}<span class="mx-srcs">${sourceLinks(r.source)}</span></td>`;
    }).join("");
    return `<tr><th scope="row">${info.name}${desc ? `<span class="mx-desc-line">${esc(desc)}</span>` : ""}</th>${cells}<td class="mx-use">${info.use}</td></tr>`;
  }).join("");
  return `<table class="mx-table mx-table-wide mx-params mx-stack">
    <caption>Table 8. Disease parameters from the literature: mean, range and sources, as published in PREVAIL</caption>
    <thead><tr><th scope="col">Parameter</th>${DISEASE_ORDER.map((d) => `<th scope="col">${LABEL[d]}</th>`).join("")}<th scope="col">In JICVP</th></tr></thead>
    <tbody>${body}</tbody></table>`;
}

async function renderVaccineParams() {
  const meta = await loadMeta();
  const rows = meta.vaccine_parameters;
  const keys = [];
  for (const r of rows) {
    const k = `${r.disease}|${r.vaccine}|${r.dose}`;
    if (!keys.includes(k)) keys.push(k);
  }
  keys.sort((a, b) => DISEASE_ORDER.indexOf(a.split("|")[0]) - DISEASE_ORDER.indexOf(b.split("|")[0]) || (+a.split("|")[2]) - (+b.split("|")[2]));
  const get = (k, p) => rows.find((r) => `${r.disease}|${r.vaccine}|${r.dose}` === k && r.parameter === p);
  const yrs = (r) => (r ? `${num(r.value)} ${r.unit === "years" ? "years" : esc(r.unit ?? "")}` : "–");
  const seen = {};
  const body = keys.map((k) => {
    const [dis, vac, dose] = k.split("|");
    const nth = (seen[dis] = (seen[dis] ?? 0) + 1);
    const used = nth === 1 ? (dis === "measles" ? "Dose 1" : "Doses 1 and 2") : dis === "measles" ? "Dose 2" : "Dose 3";
    return `<tr><th scope="row">${LABEL[dis] ?? esc(dis)}</th><td>${esc(vac)}</td><td class="num">${esc(dose)}</td>
      <td class="num">${pct(get(k, "short_term_protection")?.value)}</td><td class="num">${yrs(get(k, "short_term_waning"))}</td>
      <td class="num">${pct(get(k, "long_term_protection")?.value)}</td><td class="num">${yrs(get(k, "long_term_waning"))}</td><td>${used}</td></tr>`;
  }).join("");
  return `<table class="mx-table mx-table-wide">
    <caption>Table 9. Vaccine protection and waning, as published in PREVAIL</caption>
    <thead><tr><th scope="col">Disease</th><th scope="col">Vaccine</th><th scope="col">Dose (PREVAIL's label)</th><th scope="col">Short-term protection</th><th scope="col">Lasts (mean)</th><th scope="col">Long-term protection</th><th scope="col">Lasts (mean)</th><th scope="col">Used on this site for</th></tr></thead>
    <tbody>${body}</tbody></table>
    <p class="mx-note">Protection is the reduction in susceptibility (and in infectiousness if infected). PREVAIL's table has two rows for each disease, labelled with the doses shown; the site uses the first row for every dose but the last and the second row for the last dose. The durations for measles are not used on this site (measles vaccine protection does not wane). Literature sources for vaccine parameters are not listed in PREVAIL 0.1.0.</p>`;
}

// The values the model runs with. Durations and severity come from the Skadi form assets the page's workers load
// (identical for all settings). Vaccine protection and waning are shown as the site's reconstruction assigned them
// (data/inputs/<ISO>_<disease>.json `vaccine`, written by scripts/reconstruct.mjs) and checked against the arrays in
// the form assets served with this build: if the two differ, live runs are not using the reconstruction's values, and
// the page says so.
async function renderImplemented() {
  const meta = await loadMeta();
  const iso = meta.countries[0].iso;
  const [assets, inputs] = await Promise.all(["assets", "inputs"].map(async (kind) => Object.fromEntries(await Promise.all(DISEASE_ORDER.map(async (d) =>
    [d, await getJSON(kind === "assets" ? `stores/prevail/formAssets/${iso.toLowerCase()}__${d}.json` : `data/inputs/${iso}_${d}.json`)])))));
  const days = (rate) => (rate > 0 ? `${num(1 / rate)} days` : "–");
  const years = (rate) => (rate > 0 ? `${num(1 / rate / 365)} years` : "Lifelong");
  const first = (v) => (Array.isArray(v) ? v[0] : v);
  const row = (label, f) => `<tr><th scope="row">${label}</th>${DISEASE_ORDER.map((d) => `<td class="num">${f(assets[d], d)}</td>`).join("")}</tr>`;
  const none = `<span class="muted">–</span>`;
  const dose = (d, k) => inputs[d].vaccine?.find((v) => v.dose === k);
  const lasts = (y) => (y ? `for ${num(y)} years on average` : "does not wane");
  const shortCell = (d, k) => {
    const v = dose(d, k);
    return v ? `<span class="mx-val">${pct(v.short.protection)}</span><span class="mx-sub">${lasts(v.short.years)}</span>` : none;
  };
  const longCell = (d, k) => {
    const v = dose(d, k);
    if (!v) return none;
    if (!v.short.years) return `<span class="mx-sub">not reached</span>`;
    return `<span class="mx-val">${pct(v.long.protection)}</span><span class="mx-sub">${lasts(v.long.years)}</span>`;
  };
  // does the model file served with this build carry the same values? (strata are 1-based in the inputs file)
  const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  const rate = (y) => (y ? 1 / (y * 365) : 0);
  const differs = DISEASE_ORDER.filter((d) => {
    const a = assets[d];
    return (inputs[d].vaccine ?? []).some((v) => [[v.short, a.short_term_waning], [v.long, a.long_term_waning]].some(([x, wane]) => {
      const j = x.stratum - 1;
      return !near(a.age_vaccination_beta_modifier[j * a.n_age], x.protection) || !near(wane[j], rate(x.years));
    }));
  });
  const maxDoses = Math.max(...DISEASE_ORDER.map((d) => inputs[d].vaccine?.length ?? 0));
  const strata = Array.from({ length: maxDoses }, (_, k) => k + 1).flatMap((k) => [
    row(`Dose ${k}, short-term stratum <span class="mx-desc-line">entered when vaccinated</span>`, (a, d) => shortCell(d, k)),
    row(`Dose ${k}, long-term stratum <span class="mx-desc-line">after short-term protection wanes</span>`, (a, d) => longCell(d, k)),
  ]).join("");
  const warn = differs.length
    ? `<aside class="alert alert-danger mx-callout" role="alert"><p><strong>This build is inconsistent.</strong> The model files served with it do not carry the vaccine values above for ${esc(list(differs))}. Until the site is rebuilt, scenarios run live in the explorer use different vaccine protection and waning from the reconstruction and from the precomputed results.</p></aside>`
    : "";
  return `<table class="mx-table mx-table-wide mx-impl">
    <caption>Table 10. Values the model runs with on this site (the same in every setting)</caption>
    <thead><tr><th scope="col"></th>${DISEASE_ORDER.map((d) => `<th scope="col">${LABEL[d]}</th>`).join("")}</tr></thead>
    <tbody>
      <tr class="mx-group"><th scope="rowgroup" colspan="4">Mean durations</th></tr>
      ${row("Incubation period (E)", (a) => days(first(a.incubation_rate)))}
      ${row("Infectious period (I, Is)", (a) => days(first(a.recovery_rate)))}
      ${row("Immunity after infection (R, Rc)", (a) => years(first(a.natural_immunity_waning)))}
      <tr class="mx-group"><th scope="rowgroup" colspan="4">Vaccine protection by stratum (reduction in susceptibility and in infectiousness), and how long it lasts</th></tr>
      ${strata}
      <tr class="mx-group"><th scope="rowgroup" colspan="4">Severity and deaths</th></tr>
      ${row("Proportion severe (E → Is)", (a) => pct(first(a.prop_severe)))}
      ${row("Case fatality ratios", (a) => (Math.max(...[].concat(a.cfr_normal, a.cfr_severe)) === 0 ? "0 (not modelled)" : "see inputs"))}
    </tbody></table>
    <p class="mx-note">Vaccine values are as assigned by the site's reconstruction (point 4 under <a href="#reconstruction-changes">starting immunity</a>)${differs.length ? "" : ", and the model files served with this build carry the same values"}. After the long-term stratum, protection wanes to a lower stratum as described under <a href="#model-strata">the model</a>. Measles vaccine protection does not wane, so its long-term strata are never entered.</p>${warn}`;
}

// ------------------------------------------------------------------ numbers quoted in the text
async function fillFacts() {
  const [meta, recon] = await Promise.all([loadMeta(), loadRecon()]);
  const all = Object.values(recon.settings);
  const of = (d) => settingsOf(meta, recon, d);
  const span = (v, f, sep = " to ") => `${f(Math.min(...v))}${sep}${f(Math.max(...v))}`;

  // the worlds
  const nW = all.map((s) => s.n_worlds);
  setFact("worlds-range", `${Math.min(...nW)} to ${Math.max(...nW)}`);
  for (const d of DISEASE_ORDER) setFact(`worlds-${d}`, String(of(d)[0]?.n_worlds ?? ""));
  const seeds = recon.method.seeds;
  setFact("seeds", seeds === 1 ? "once" : seeds === 2 ? "twice" : `${seeds} times`);
  setFact("coverage-year", String(Math.max(...all.map((s) => s.coverage_year))));
  setFact("recon-date", `generated ${recon.generated}`);
  setFact("recon-summary", `The site's reconstruction, generated ${recon.generated}: ${all.length} settings and diseases, ${nW.reduce((a, b) => a + b, 0).toLocaleString("en-GB")} historical runs`);

  // measles: the Shiny inputs, and the two groups in the reconstruction
  const m = of("measles");
  const old = m.filter((s) => s.shiny);
  if (old.length) {
    setFact("shiny-reff-measles", span(old.map((s) => s.shiny.reff), (v) => v.toFixed(1)));
    setFact("shiny-susc-measles", span(old.map((s) => s.shiny.susc), (v) => pct(v, 0)));
  }
  const item = (s, withSince) => `${esc(s.name)} ${rn(s.reff.med)}${withSince ? ` (${rn(s.reff.lo, s.reff.med)} to ${rn(s.reff.hi, s.reff.med)}; no circulation since ${s.last_circulating})` : ""}`;
  const circ = m.filter((s) => s.circulating_now), gap = m.filter((s) => !s.circulating_now && s.reff.med >= 1).sort((a, b) => b.reff.med - a.reff.med);
  const held = m.filter((s) => !s.circulating_now && s.reff.med < 1);
  if (circ.length && gap.length) {
    const below = circ.every((s) => s.reff.med < 1);
    const html = `For measles the reconstruction falls into two broad groups. Where measles <strong>still circulates</strong>, the reproduction number sits ${below ? "a little below 1" : "close to 1"} between epidemics, as it must on average where a disease is endemic: ${list(circ.map((s) => item(s)))}. ` +
      `Where <strong>transmission has been interrupted</strong>, immunity depends on vaccination alone, and where coverage has been low the reproduction number is above 1, so an introduced infection can spread at once: ${list(gap.map((s) => item(s, true)))}.` +
      (held.length ? ` In ${list(held.map((s) => `${esc(s.name)} (${rn(s.reff.med)}; no circulation since ${s.last_circulating})`))} circulation stopped recently and the reproduction number is still below 1.` : "");
    $$('[data-fact-html="measles-groups"]').forEach((el) => (el.innerHTML = html));
  }
  const rep = m.filter(reportingShown).sort((a, b) => a.implied_reporting.med - b.implied_reporting.med);
  if (rep.length > 1) {
    const a = rep[0], b = rep[rep.length - 1];
    setFact("reporting-measles", `For measles the middle estimate runs from ${small(a.implied_reporting.med)} in ${a.name} to ${small(b.implied_reporting.med)} in ${b.name}.`);
  }

  // the benchmark: who is susceptible in the site's United Kingdom (age groups 0-4 and 25-44)
  const uk = recon.settings.GBR_measles;
  if (uk?.suscByAge) {
    const adults = uk.suscByAge.slice(5, 9);
    setFact("benchmark-ages", `UKHSA has about 1% of people aged 25 and over susceptible and 17% to 19% of under-fives outside London, while the site's reconstruction has ${span(adults, (v) => pct(v, 0))} of 25 to 44 year olds effectively susceptible, ${pct(uk.suscByAge[0], 0)} of under-fives, and a higher share susceptible overall`);
  }
  const dip = recon.settings.GBR_diphtheria;
  if (dip) setFact("gbr-diphtheria-reff", `${rn(dip.reff.med)} (range ${rn(dip.reff.lo, dip.reff.med)} to ${rn(dip.reff.hi, dip.reff.med)})`);
}
