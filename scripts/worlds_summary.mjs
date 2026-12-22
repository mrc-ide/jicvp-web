// Summarise the fitted worlds the site ships (site/inputs/<ISO>_<disease>.json, written upstream by
// PREVAIL::write_jicvp_inputs() from a calibration to serosurveys) into one small file the pages read:
// site/worlds.json. Nothing here runs the model: it reads the worlds and the form assets only.
//
// Per setting and disease: how many worlds, whether the setting has its own serosurvey for that disease, the latest
// reported coverage, whether the disease is taken to be circulating, and the weighted spread across worlds of the
// reproduction number today, effective susceptibility (by age too) and R0, plus the same for the more- and
// less-immune thirds the explorer's "Starting immunity" control offers.
//
// It also carries forward, unchanged, the pre-2026 diagnostics the fit does not produce: modelled infections by year
// against cases reported to WHO, what that implies about reporting, and the Shiny JICVP's own starting immunity for
// comparison. Those come from the site's earlier year-by-year reconstruction (site/reconstruction.json) and the
// pages say so where they are shown.
//
//   node scripts/worlds_summary.mjs [path/to/predicted_immunity.csv]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { immunityProfile, worldQuantiles, worldSubset, IMMUNITY } from "../src/summary.js";
import { ageLower } from "../src/ages.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
// the upstream table of predicted immunity: `fitted` says whether this country has its own serosurvey for the disease
// (pass its path as the first argument or in PREDICTED_IMMUNITY; with neither, the flags already in site/worlds.json are kept)
const FITTED_CSV = process.argv[2] ?? process.env.PREDICTED_IMMUNITY ?? null;

const r = (v, sig = 4) => (v == null || !Number.isFinite(v) ? null : +v.toPrecision(sig));
const rq = (q, sig = 4) => ({ lo: r(q.lo, sig), q1: r(q.q1, sig), med: r(q.med, sig), q3: r(q.q3, sig), hi: r(q.hi, sig) });

/** which country x disease have their own serosurvey, from the upstream table (a bare CSV: no quoted commas) */
function fittedFlags(file) {
  if (!file || !existsSync(file)) {
    console.warn(`${file ?? "no predicted_immunity.csv given"} not found: keeping the serosurvey flags already in site/worlds.json`);
    return null;
  }
  const lines = readFileSync(file, "utf8").trim().split("\n");
  const head = lines[0].split(",").map((s) => s.replaceAll('"', ""));
  const [ci, cd, cf] = ["iso3", "disease", "fitted"].map((k) => head.indexOf(k));
  const out = {};
  for (const line of lines.slice(1)) {
    const c = line.split(",").map((s) => s.replaceAll('"', ""));
    out[`${c[ci]}_${c[cd]}`] = c[cf].toUpperCase() === "TRUE";
  }
  return out;
}

const meta = read("site/meta.json");
const old = existsSync(join(root, "site/worlds.json")) ? read("site/worlds.json") : null;
// the earlier reconstruction, for the pre-2026 diagnostics the fit does not produce
const recon = existsSync(join(root, "site/reconstruction.json")) ? read("site/reconstruction.json") : { settings: {} };
const fitted = fittedFlags(FITTED_CSV);

const settings = {};
const R0all = {};
for (const c of meta.countries) for (const d of meta.diseases) {
  const k = `${c.iso}_${d.id}`;
  const inputs = read(`site/inputs/${k}.json`);
  const base = read(`stores/prevail/formAssets/${c.iso.toLowerCase()}__${d.id}.json`);
  const W = inputs.worlds;
  const prof = immunityProfile(base, inputs);
  const band = (name) => {
    const ii = worldSubset(W, { immunity: name });
    const ws = ii.map((i) => W[i]);
    const tot = ws.reduce((a, w) => a + w.w, 0);
    return { n: ws.length, weight: r(tot, 3), reff: rq(worldQuantiles(ws, (w) => w.reff)), susc: rq(worldQuantiles(ws, (w) => w.susc)), R0: rq(worldQuantiles(ws, (w) => w.R0)) };
  };
  const o = recon.settings?.[k] ?? {};
  (R0all[d.id] ??= []).push(...W.map((w) => [w.R0, w.w]));
  settings[k] = {
    iso: c.iso, disease: d.id,
    n_worlds: W.length,
    // does this country have a serosurvey of its own for this disease, or is it borrowing from countries that do
    fitted: fitted ? !!fitted[k] : (old?.settings?.[k]?.fitted ?? null),
    coverage: inputs.routine.coverage, coverage_year: inputs.routine.year,
    circulating_now: inputs.circulating.now, last_circulating: inputs.circulating.last_year,
    year_start: inputs.year_start,
    population: Math.round(prof.population),
    reff: rq(prof.reff), p_reff_above_1: r(prof.pReffAbove1, 3),
    susc: rq(prof.susc),
    // by the model's age groups, whose lower bounds are `ages` (single years under five, then five-year groups)
    ages: ageLower(inputs.age_breaks),
    suscByAge: prof.rows.map((x) => r(x.eff_susc, 3)),
    popByAge: prof.rows.map((x) => Math.round(x.population)),
    R0: rq(worldQuantiles(W, (w) => w.R0)),
    bands: Object.fromEntries(Object.keys(IMMUNITY).map((n) => [n, band(n)])),
    // from the earlier reconstruction, not from the fit
    infections_per_year: o.infections_per_year ?? null, reported_per_year: o.reported_per_year ?? null,
    implied_reporting: o.implied_reporting ?? null, history: o.history ?? null, shiny: o.shiny ?? null,
  };
}

const out = {
  generated: new Date().toISOString().slice(0, 10),
  draws: Math.max(...Object.values(settings).map((s) => s.n_worlds)),
  R0: Object.fromEntries(Object.entries(R0all).map(([d, v]) => [d, rq(worldQuantiles(v.map(([R0, w]) => ({ R0, w })), (x) => x.R0))])),
  settings,
};
writeFileSync(join(root, "site/worlds.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`site/worlds.json: ${Object.keys(settings).length} settings, ${Object.values(settings).reduce((a, s) => a + s.n_worlds, 0)} worlds`);
