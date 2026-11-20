// Methods and about page: table of contents with scroll-spy, the model diagrams, and tables rendered from the data
// the site ships (data/meta.json, the Skadi form assets and data/precomputed/overview.json), so they cannot drift
// from what the model uses. Sets window.__methodsReady once every table has rendered (or failed visibly).
import { $, $$, esc, getJSON, initPage, loadMeta, loadOverview, setFact, slug } from "../common.js";
import { diagramSVG, infectionTall, infectionWide, vaccinationTall, vaccinationWide } from "../methods/diagram.js";

/* global __BUILD_INFO__ */
const BUILD = typeof __BUILD_INFO__ !== "undefined" ? __BUILD_INFO__ : null;

initPage("methods");
buildToc();
drawDiagrams();
fillBuildInfo();
fillSiteUrl();
setupCopy();

liftCaptions();
Promise.allSettled([
  slot("start-immunity", renderStartImmunity),
  slot("disease-params", renderDiseaseParams),
  slot("r0", renderR0),
  slot("vaccine-params", renderVaccineParams),
  slot("implemented", renderImplemented),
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
  const v = BUILD?.validation;
  const status = v ? (v.pass ? "passed" : "did not pass") : "";
  const text = v
    ? `${v.summary ? `${v.summary[0].toUpperCase()}${v.summary.slice(1)}` : status[0].toUpperCase() + status.slice(1)}${v.date ? ` (${v.date})` : ""}.`
    : "Validation results are stamped at build time; this build has none.";
  $$("[data-build=validation]").forEach((el) => (el.textContent = text));
  const stamp = $("#mx-validation-stamp");
  if (stamp) {
    stamp.innerHTML = v
      ? `<strong>This build ${esc(status)} validation:</strong> ${esc(text)}`
      : "Validation results are stamped at build time; this build was not stamped with any.";
    stamp.classList.toggle("mx-stamp-fail", !!v && !v.pass);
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

async function slot(name, render) {
  const el = $(`[data-table="${name}"]`);
  if (!el) return;
  try {
    el.innerHTML = await render();
  } catch (e) {
    console.warn(`methods: table ${name}`, e);
    el.innerHTML = `<p class="chart-error">This table could not be loaded (${esc(e.message)}). Please reload the page.</p>`;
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
const millions = (v) => `${(v / 1e6).toFixed(v >= 1e7 ? 1 : 2)}m`;

const DISEASE_ORDER = ["measles", "diphtheria", "pertussis"];
const LABEL = { measles: "Measles", diphtheria: "Diphtheria", pertussis: "Pertussis" };

// how each published parameter enters the model in JICVP (PREVAIL 0.1.0)
const PARAM_INFO = {
  "incubation period": { name: "Incubation period", use: "Mean time from E to I" },
  "infectious period": { name: "Infectious period", use: "Mean time in I and Is" },
  R0: { name: "Basic reproduction number, R<sub>0</sub>", use: "Not used directly: JICVP has its own R<sub>0</sub> values (Table 4)" },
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
    <caption>Table 3. Disease parameters from the literature: mean, range and sources, as published in PREVAIL</caption>
    <thead><tr><th scope="col">Parameter</th>${DISEASE_ORDER.map((d) => `<th scope="col">${LABEL[d]}</th>`).join("")}<th scope="col">In JICVP</th></tr></thead>
    <tbody>${body}</tbody></table>`;
}

async function renderR0() {
  const meta = await loadMeta();
  const lit = (d) => meta.disease_parameters.find((r) => r.parameter === "R0" && r.disease.toLowerCase() === d);
  const body = DISEASE_ORDER.map((id) => {
    const d = meta.diseases.find((x) => x.id === id);
    const l = lit(id);
    return `<tr><th scope="row">${d.label}</th>
      <td>${l ? `${num(l.mean)} (${num(l.lower)}–${num(l.upper)})` : "–"}</td>
      <td class="num"><strong>${d.R0_default}</strong></td>
      <td class="num">${Math.min(...d.R0)}–${Math.max(...d.R0)}</td>
      <td class="num">${pct(1 / d.R0_default)}</td></tr>`;
  }).join("");
  return `<table class="mx-table">
    <caption>Table 4. R<sub>0</sub> in JICVP</caption>
    <thead><tr><th scope="col">Disease</th><th scope="col">Literature estimate (range)</th><th scope="col">Default</th><th scope="col">Values available</th><th scope="col">Threshold 1/R<sub>0</sub> at default</th></tr></thead>
    <tbody>${body}</tbody></table>
    <p class="mx-note">JICVP keeps the R<sub>0</sub> values of the Shiny version: the default and three either side, in whole numbers. Each has its own reconstruction of starting immunity. The diphtheria default (4) is above the literature's central estimate, and the pertussis default (12) below it.</p>`;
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
  const body = keys.map((k) => {
    const [dis, vac, dose] = k.split("|");
    return `<tr><th scope="row">${LABEL[dis] ?? esc(dis)}</th><td>${esc(vac)}</td><td class="num">${esc(dose)}</td>
      <td class="num">${pct(get(k, "short_term_protection")?.value)}</td><td class="num">${yrs(get(k, "short_term_waning"))}</td>
      <td class="num">${pct(get(k, "long_term_protection")?.value)}</td><td class="num">${yrs(get(k, "long_term_waning"))}</td></tr>`;
  }).join("");
  return `<table class="mx-table mx-table-wide">
    <caption>Table 5. Vaccine protection and waning, as published in PREVAIL</caption>
    <thead><tr><th scope="col">Disease</th><th scope="col">Vaccine</th><th scope="col">Dose</th><th scope="col">Short-term protection</th><th scope="col">Lasts (mean)</th><th scope="col">Long-term protection</th><th scope="col">Lasts (mean)</th></tr></thead>
    <tbody>${body}</tbody></table>
    <p class="mx-note">Protection is the reduction in susceptibility (and in infectiousness if infected). Doses are numbered as in PREVAIL's <code>vaccine_parameters</code> table. Literature sources for vaccine parameters are not listed in PREVAIL 0.1.0.</p>`;
}

// the values the model actually runs with, from the Skadi form assets (identical for all settings)
async function renderImplemented() {
  const meta = await loadMeta();
  const iso = meta.countries[0].iso.toLowerCase();
  const assets = Object.fromEntries(await Promise.all(DISEASE_ORDER.map(async (d) => [d, await getJSON(`stores/prevail/formAssets/${iso}__${d}.json`)])));
  const days = (rate) => (rate > 0 ? `${num(1 / rate)} days` : "–");
  const years = (rate) => (rate > 0 ? `${num(1 / rate / 365)} years` : "Lifelong");
  const first = (v) => (Array.isArray(v) ? v[0] : v);
  const row = (label, f) => `<tr><th scope="row">${label}</th>${DISEASE_ORDER.map((d) => `<td class="num">${f(assets[d])}</td>`).join("")}</tr>`;
  const prot = (a, j) => {
    if (j >= a.n_vacc) return `<span class="muted">–</span>`;
    const m = a.age_vaccination_beta_modifier.slice(j * a.n_age, (j + 1) * a.n_age);
    const lo = Math.min(...m), hi = Math.max(...m);
    const txt = Math.abs(hi - lo) < 1e-9 ? pct(lo) : `${pct(lo)}–${pct(hi)}`;
    return hi > 1 || lo < 0 ? `<span class="mx-flag" title="Outside the valid range 0 to 100%">${txt}<sup>*</sup></span>` : txt;
  };
  const maxStrata = Math.max(...DISEASE_ORDER.map((d) => assets[d].n_vacc));
  // model strata, 0-based j: 0 unvaccinated; for dose k, 2k is short-term (entered when vaccinated), 2k - 1 long-term
  const strata = Array.from({ length: (maxStrata - 1) / 2 }, (_, k) => k + 1).flatMap((k) => [
    row(`Dose ${k}, short-term stratum <span class="mx-desc-line">entered when vaccinated</span>`, (a) => prot(a, 2 * k)),
    row(`Dose ${k}, long-term stratum <span class="mx-desc-line">after short-term protection wanes</span>`, (a) => prot(a, 2 * k - 1)),
  ]).join("");
  const anyFlag = DISEASE_ORDER.some((d) => assets[d].age_vaccination_beta_modifier.some((m) => m > 1 || m < 0));
  return `<table class="mx-table mx-table-wide mx-impl">
    <caption>Table 6. Values used by the model (PREVAIL 0.1.0 inputs, the same in every setting)</caption>
    <thead><tr><th scope="col"></th>${DISEASE_ORDER.map((d) => `<th scope="col">${LABEL[d]}</th>`).join("")}</tr></thead>
    <tbody>
      <tr class="mx-group"><th scope="rowgroup" colspan="4">Mean durations</th></tr>
      ${row("Incubation period (E)", (a) => days(first(a.incubation_rate)))}
      ${row("Infectious period (I, Is)", (a) => days(first(a.recovery_rate)))}
      ${row("Immunity after infection (R, Rc)", (a) => years(first(a.natural_immunity_waning)))}
      ${row("Short-term vaccine protection", (a) => years(first(a.short_term_waning)))}
      ${row("Long-term vaccine protection", (a) => years(first(a.long_term_waning)))}
      <tr class="mx-group"><th scope="rowgroup" colspan="4">Vaccine protection by stratum (reduction in susceptibility and infectiousness)</th></tr>
      ${strata}
      <tr class="mx-group"><th scope="rowgroup" colspan="4">Severity and deaths</th></tr>
      ${row("Proportion severe (E → Is)", (a) => pct(first(a.prop_severe)))}
      ${row("Case fatality ratios", (a) => (Math.max(...[].concat(a.cfr_normal, a.cfr_severe)) === 0 ? "0 (not modelled)" : "see inputs"))}
    </tbody></table>
    ${anyFlag ? `<p class="mx-note"><sup>*</sup> Outside the valid range of 0 to 100%; the model uses the value as it is. For effective susceptibility, this site counts protection above 100% as 100%. See <a href="#known-issues">known issues</a>.</p>` : ""}`;
}

// effective susceptibility at the start of every scenario, against 1/R0
async function renderStartImmunity() {
  const [meta, ov] = await Promise.all([loadMeta(), loadOverview()]);
  const rows = ov.rows;
  const cell = (r) => {
    if (!r) return "<td>–</td>";
    const w = Math.min(100, 100 * r.effSusc), t = Math.min(100, 100 * r.threshold);
    return `<td class="mx-es"><span class="mx-es-val">${pct(r.effSusc, 0)}</span><span class="mx-bar" aria-hidden="true"><i style="width:${w.toFixed(1)}%"></i><b style="left:${t.toFixed(1)}%"></b></span></td>`;
  };
  const countries = [...meta.countries].sort((a, b) => a.name.localeCompare(b.name));
  const find = (iso, d) => rows.find((r) => r.iso === iso && r.disease === d);
  const body = countries.map((c) => {
    const pop = find(c.iso, "measles")?.population;
    return `<tr><th scope="row">${esc(c.name)}</th><td class="num">${pop ? millions(pop) : "–"}</td>${DISEASE_ORDER.map((d) => cell(find(c.iso, d))).join("")}</tr>`;
  }).join("");
  const head = DISEASE_ORDER.map((d) => {
    const D = meta.diseases.find((x) => x.id === d);
    return `<th scope="col">${D.label}<span class="mx-th-sub">R<sub>0</sub> ${D.R0_default} · threshold ${pct(1 / D.R0_default)}</span></th>`;
  }).join("");

  // facts used in the limitations text
  for (const d of DISEASE_ORDER) {
    const v = rows.filter((r) => r.disease === d).map((r) => r.effSusc);
    if (v.length) setFact(`es-${d}`, `${pct(Math.min(...v), 0).replace("%", "")}% to ${pct(Math.max(...v), 0)}`);
  }
  const perPerson = rows.filter((r) => r.disease === "pertussis" && r.totalKeep).map((r) => r.totalKeep.med / r.population);
  if (perPerson.length) setFact("pertussis-per-person", `${Math.min(...perPerson).toFixed(1)} to ${Math.max(...perPerson).toFixed(1)}`);

  return `<table class="mx-table mx-table-wide mx-start">
    <caption>Table 1. Effective susceptibility at the start of every scenario, at the default R<sub>0</sub></caption>
    <thead><tr><th scope="col">Setting</th><th scope="col">Model population</th>${head}</tr></thead>
    <tbody>${body}</tbody></table>
    <p class="mx-note mx-start-key"><span class="mx-bar mx-bar-key" aria-hidden="true"><i style="width:60%"></i><b style="left:25%"></b></span> Bar: effective susceptibility; tick: the outbreak threshold 1/R<sub>0</sub>. Model population is at the start of the scenario.</p>`;
}
