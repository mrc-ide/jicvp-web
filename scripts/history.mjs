// RETIRED with scripts/reconstruct.mjs: this builds the inputs of the site's earlier year-by-year reconstruction,
// which no longer sets the starting point of any scenario.
//
// JICVP reconstruction v2: build the parameters for a 1950-2025 historical run of PREVAIL (the model itself is
// unchanged) from PREVAIL's historical parameter sets (data-raw/history, exported by data-raw/export_history.R:
// demography, contact matrix, natural history, WHO-reported cases) and the raw vaccination data
// (data-raw/vaccination, exported by data-raw/export_vaccination.R).
//
// What differs from the inputs the Shiny JICVP shipped (PREVAIL 0.1.0's data pipeline), and why:
//  1. Transmission follows the evidence that the disease was circulating. The shipped inputs switched transmission
//     off at the first WHO-reported case (1980 for most settings) and from then on only seeded the *reported* cases,
//     so cohorts born since 1980 had no infection-derived immunity beyond the few cases that were reported. Reported
//     cases badly under-count infections but do show whether a disease was circulating at all, so here transmission
//     is on (at R0) in every year with at least TRANSMISSION_THRESHOLD (2) reported cases per million people, and
//     before reporting starts, and off in years without (a year with no report keeps the previous year's status).
//     Pertussis is the exception: it circulates everywhere whether reported or not, so it is always on. Endemic
//     settings therefore build immunity through infection, at whatever scale the model implies, while settings that
//     interrupted transmission (measles in the Americas since about 2000, diphtheria in the United Kingdom) rely on
//     vaccination from then on. Reported cases are still seeded each year, as PREVAIL does.
//  2. Routine vaccination rates give the reported coverage. The model moves people out of an age group at a constant
//     rate a (1/5 per year), so with a daily vaccination probability h the share vaccinated on leaving the group is
//     h / (h + a). The shipped inputs used h = -ln(1 - c) / (5 * 365), which assumes five full years of exposure and
//     gives 62% for a reported coverage c of 81%, 70% for 90% and can never exceed about 82%. Here h = a c / (1 - c).
//  3. Every dose is given, at the right age. In the shipped inputs one age (the median over a country's whole
//     schedule) was used for every dose, read in each dose's own unit, so the United Kingdom's first measles dose
//     ("Y1") was given at 14 years and landed in the 20-24 age group: no child under 20 was vaccinated against
//     measles. The second DTP dose had a rate of zero everywhere (WUENIC reports DTP1 and DTP3 only), so nobody
//     progressed beyond one dose. Here first doses are given in the 0-4 group, the second measles dose in the group
//     of its scheduled age, dose 2 of DTP
//     is taken as the mean of DTP1 and DTP3 coverage, and later doses are given to earlier-dose recipients at the
//     rate that reproduces the reported coverage of the later dose.
//  4. Vaccine protection is assigned to the strata the model means. The model vaccinates people into a dose's
//     short-term stratum (odd index) and wanes them into its long-term stratum (even index); the shipped inputs had
//     the two swapped, used the second dose's values for both measles doses and added two rows together for one
//     pertussis stratum (a "protection" of 1.75).
//     Measles vaccine protection does not wane here. PREVAIL's table has one-dose protection falling from 93% to 85%
//     after 15 years and to nothing after a further 25; with transmission on, that makes measles endemic among
//     adults in the United Kingdom at hundreds of thousands of infections a year, which surveillance rules out
//     (waning of measles vaccine immunity is about 0.04% a year: Robert et al., Lancet Public Health 2024).
//     Diphtheria and pertussis vaccine protection wanes as in PREVAIL's table.
//  5. Supplementary immunisation activities (VIMC) are applied in their year as a rate that reaches the stated share
//     of each age group, to anyone who can still receive a dose.
//  6. The share of children missed by vaccination is uncertain: `accuracy` multiplies the odds of being vaccinated
//     (equivalently every vaccination rate). 1 takes coverage data at face value; 2 halves the unvaccinated share at
//     high coverage (the UKHSA 2023 measles risk assessment's "50% of those recorded as unvaccinated are
//     vaccinated"); 0.5 doubles it (over-reported coverage).
//  7. The last year has births. PREVAIL's historical sets have no births, deaths or migration after the last UN WPP
//     year (2023); the final year with data is carried forward (see the code).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
export const YEAR0 = 1950;
export const DOSE1 = { measles: "MCV1", diphtheria: "DTPCV1", pertussis: "DTPCV1" };
export const LAST = { measles: "MCV2", diphtheria: "DTPCV3", pertussis: "DTPCV3" };
export const MAX_COVERAGE = 0.99;
export const VACCINE_WANES = { measles: false, diphtheria: true, pertussis: true };
export const TRANSMISSION_THRESHOLD = 2; // reported cases per million people per year
// pertussis circulates everywhere, reported or not, so its transmission is always on
export const TRANSMISSION = { measles: "reported", diphtheria: "reported", pertussis: "always" };

/** for each year from 1950: was the disease circulating? (see point 1 above) */
export function transmissionYears(V, disease, population, yearEnd) {
  const rep = V.cases?.[disease];
  const out = [];
  let status = true;
  for (let y = YEAR0; y < yearEnd; y++) {
    const i = rep ? rep.year.indexOf(y) : -1;
    if (i >= 0 && rep.cases[i] != null) status = rep.cases[i] >= (TRANSMISSION_THRESHOLD * population) / 1e6;
    out.push(status);
  }
  return out;
}

// whole numbers summing to n, in proportion to w (largest remainders)
function apportion(n, w) {
  const tot = w.reduce((a, b) => a + b, 0);
  const raw = w.map((v) => (n * v) / tot), out = raw.map(Math.floor);
  let left = Math.round(n) - out.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
  return out;
}
const odds = (c) => { const x = Math.min(Math.max(c, 0), MAX_COVERAGE); return x / (1 - x); };

let META = null;
export function loadRaw(iso, disease) {
  META ??= read("site/meta.json");
  return { H: read(`data-raw/history/${iso}_${disease}.json`), V: read(`data-raw/vaccination/${iso}.json`), meta: META };
}

/** yearly series (1950 .. end) from sparse {year, coverage}: 0 before `intro`, a ramp to the first reported value
 *  over at most five years from the introduction year (as PREVAIL does), linear interpolation inside, carried forward
 *  at the end */
export function yearlyCoverage(series, pre, yearEnd) {
  const n = yearEnd - YEAR0;
  const out = new Array(n).fill(0);
  if (!series || !series.year.length) return out;
  const first = series.year[0], firstC = series.coverage[0];
  const known = new Map(series.year.map((y, i) => [y, series.coverage[i]]));
  for (let y = YEAR0; y < yearEnd; y++) {
    let c;
    if (known.has(y)) c = known.get(y);
    else if (y < first) {
      if (!pre || y < pre.introduction_year) c = 0;
      else {
        const start = Math.min(pre.starting_coverage, firstC);
        c = start + (firstC - start) * Math.min(1, (y - pre.introduction_year) / 5);
      }
    } else {
      const before = Math.max(...series.year.filter((v) => v < y));
      const after = series.year.filter((v) => v > y);
      c = after.length ? known.get(before) + ((known.get(Math.min(...after)) - known.get(before)) * (y - before)) / (Math.min(...after) - before) : known.get(before);
    }
    out[y - YEAR0] = c;
  }
  return out;
}

/** protection and waning by vaccination stratum (0-based index j: 0 unvaccinated, dose d: long = 2d - 1, short = 2d).
 *  PREVAIL's table has two rows per disease; the last dose uses the second row and earlier doses the first. */
export function vaccineArrays(meta, disease, nAge, nVacc, wanes = VACCINE_WANES[disease]) {
  const rows = meta.vaccine_parameters.filter((r) => r.disease === disease);
  const doses = [...new Set(rows.map((r) => r.dose))].sort((a, b) => a - b);
  const row = (dose) => Object.fromEntries(rows.filter((r) => r.dose === dose).map((r) => [r.parameter, r.value]));
  const A = row(doses[0]), B = row(doses[doses.length - 1]);
  const nDose = (nVacc - 1) / 2;
  const prot = new Array(nAge * nVacc).fill(0), shortW = new Array(nVacc).fill(0), longW = new Array(nVacc).fill(0);
  const table = [];
  for (let d = 1; d <= nDose; d++) {
    const r = d === nDose ? B : A;
    const jl = 2 * d - 1, js = 2 * d;
    for (let i = 0; i < nAge; i++) { prot[i + nAge * js] = r.short_term_protection; prot[i + nAge * jl] = r.long_term_protection; }
    shortW[js] = wanes ? 1 / (r.short_term_waning * 365) : 0;
    longW[jl] = wanes ? 1 / (r.long_term_waning * 365) : 0;
    table.push({ dose: d, short: { stratum: js + 1, protection: r.short_term_protection, years: wanes ? r.short_term_waning : null }, long: { stratum: jl + 1, protection: r.long_term_protection, years: wanes ? r.long_term_waning : null } });
  }
  return { age_vaccination_beta_modifier: prot, short_term_waning: shortW, long_term_waning: longW, table };
}

/** coverage by dose and year, from WUENIC: [dose 1, dose 2, (dose 3)] each a yearly array from 1950 */
export function doseCoverage(V, disease, yearEnd) {
  const pre = V.pre1980?.[disease];
  if (disease === "measles") {
    return [yearlyCoverage(V.routine.MCV1, pre, yearEnd), yearlyCoverage(V.routine.MCV2, null, yearEnd)];
  }
  const c1 = yearlyCoverage(V.routine.DTPCV1, pre, yearEnd), c3 = yearlyCoverage(V.routine.DTPCV3, pre, yearEnd);
  return [c1, c1.map((v, y) => (v + Math.min(c3[y], v)) / 2), c3.map((v, y) => Math.min(v, c1[y]))];
}

/** daily vaccination probabilities for one year: [age + nAge * stratum], indexed by the stratum people leave */
export function routineHazards({ nAge, nVacc, agingRate, cov, ageGroups, accuracy = 1 }) {
  const h = new Array(nAge * nVacc).fill(0);
  cov.forEach((c, d) => {
    if (!(c > 0)) return;
    const g = ageGroups[d], a = agingRate[g];
    const q = d === 0 ? c : cov[d - 1] > 0 ? Math.min(c / cov[d - 1], 1) : 0;
    const rate = Math.min(accuracy * a * odds(q), 1);
    if (d === 0) h[g] = rate;
    else { h[g + nAge * (2 * d - 1)] = rate; h[g + nAge * (2 * d)] = rate; }
  });
  return h;
}

/**
 * Parameters for the historical run of one "world".
 * opts: { R0, accuracy, importFloor } ; original: true reproduces the shipped inputs (for comparison)
 */
export function historyParams(iso, disease, opts, raw = loadRaw(iso, disease)) {
  const { H, V, meta } = raw;
  const p = { ...H.params };
  const nAge = p.n_age, nVacc = p.n_vacc, n3 = nAge * nVacc;
  const yearEnd = H.year_end, nYears = yearEnd - YEAR0;
  if (opts.original) {
    const off = H.transmission_off_day;
    if (off == null) { p.R0 = [opts.R0]; p.tt_R0 = [0]; p.no_R0_changes = 1; } else { p.R0 = [opts.R0, 0]; p.tt_R0 = [0, off]; p.no_R0_changes = 2; }
    return { params: p, days: nYears * 365, info: null };
  }
  // 0. demography for the final year. PREVAIL's historical sets end with the last UN WPP year (2023): births,
  //    deaths, the reproductive-age weights and migration are all zero for 2024, so a history run to the start of
  //    2025 has a year with no births (the 0-4 group ends up about a fifth too small and over-vaccinated). Carry the
  //    last year with data forward.
  for (const [name, per] of [["crude_birth", nAge], ["crude_death", nAge], ["repro_weight", nAge], ["migration_in_number", n3], ["migration_distribution_values", 6]]) {
    const a = p[name].slice(), n = a.length / per;
    const empty = (k) => { for (let e = 0; e < per; e++) if (a[k * per + e] !== 0) return false; return true; };
    let last = n - 1;
    while (last > 0 && empty(last)) last--;
    for (let k = last + 1; k < n; k++) for (let e = 0; e < per; e++) a[k * per + e] = a[last * per + e];
    p[name] = a;
  }
  // 1. transmission on in the years the disease was circulating
  const pop = H.population_final, popTot = pop.reduce((a, b) => a + b, 0);
  // population_final is in thousands (UN WPP)
  const on = (opts.transmission ?? TRANSMISSION[disease]) === "always" ? new Array(nYears).fill(true) : transmissionYears(V, disease, 1000 * popTot, yearEnd);
  p.R0 = on.map((v) => (v ? opts.R0 : 0));
  p.tt_R0 = on.map((_, y) => y * 365);
  p.no_R0_changes = nYears;
  // 4. protection and waning
  const va = vaccineArrays(meta, disease, nAge, nVacc, opts.wanes ?? VACCINE_WANES[disease]);
  p.age_vaccination_beta_modifier = va.age_vaccination_beta_modifier;
  p.short_term_waning = va.short_term_waning;
  p.long_term_waning = va.long_term_waning;
  // 2, 3, 5, 6. vaccination
  const cov = doseCoverage(V, disease, yearEnd);
  const sched = V.schedule ?? {};
  const group = (age) => (age != null && age >= 5 ? Math.min(nAge - 1, Math.floor(age / 5)) : 0);
  const ageGroups = disease === "measles" ? [0, group(sched.MCV2)] : [0, 0, 0];
  const sia = V.sia?.[disease];
  const vacc = new Array(n3 * nYears).fill(0);
  for (let y = 0; y < nYears; y++) {
    const h = routineHazards({ nAge, nVacc, agingRate: p.aging_rate, cov: cov.map((c) => c[y]), ageGroups, accuracy: opts.accuracy ?? 1 });
    if (sia) {
      const byGroup = new Array(nAge).fill(0);
      sia.year.forEach((yr, i) => { if (yr === YEAR0 + y) byGroup[Math.min(nAge - 1, Math.floor(sia.age[i] / 5))] += sia.coverage[i] / 5; });
      byGroup.forEach((c, g) => {
        if (!(c > 0)) return;
        const rate = -Math.log(1 - Math.min(c, MAX_COVERAGE)) / 365;
        for (let j = 0; j < nVacc - 2; j++) h[g + nAge * j] = Math.min(1, h[g + nAge * j] + rate);
      });
    }
    for (let e = 0; e < n3; e++) vacc[y * n3 + e] = h[e];
  }
  p.vaccination_coverage = vacc;
  p.tt_vaccination_coverage = Array.from({ length: nYears }, (_, y) => y * 365);
  p.no_vacc_changes = nYears;
  // importations: WHO-reported cases as a one-day pulse at the start of each year (as PREVAIL), never fewer than a
  // handful, so that infection is re-introduced after fade-out; placed by age in proportion to the population
  const floor = opts.importFloor ?? 10;
  const rep = V.cases?.[disease];
  const tt = [0], seeded = [];
  const slice = (n) => { const s = new Array(n3).fill(0); if (n > 0) apportion(n, pop).forEach((v, a) => (s[a] = v)); return s; };
  for (let y = 0; y < nYears; y++) {
    const i = rep ? rep.year.indexOf(YEAR0 + y) : -1;
    const n = Math.max(floor, i >= 0 && rep.cases[i] != null ? rep.cases[i] : 0);
    if (y > 0) tt.push(y * 365);
    seeded.push(...slice(n));
    tt.push(y * 365 + 1);
    seeded.push(...slice(0));
  }
  p.seeded = seeded;
  p.tt_seeded = tt;
  p.no_seeded_changes = tt.length;
  const latest = cov.map((c) => c[nYears - 1]);
  return {
    params: p, days: nYears * 365,
    info: {
      coverage_latest: latest, ageGroups, vaccine: va.table, latest_year: Math.max(...(V.routine[DOSE1[disease]]?.year ?? [yearEnd - 1])),
      transmission: on, circulating_now: on[nYears - 1], last_circulating: on.lastIndexOf(true) >= 0 ? YEAR0 + on.lastIndexOf(true) : null,
    },
  };
}
