// Validation: the browser model reproduces PREVAIL in R (dust2/C++) draw for draw.
//
// For each reference in tests/reference/<ISO>_<disease>_<R0>/ (written by data-raw/reference_runs.R: JICVP's
// generate_model_data() call, 3 years, 10 infections introduced in year 0, routine immunisation stopped ("change") or
// maintained ("no_change")):
//   1. R's prepared parameters + each particle's xoshiro256+ state from dust2::dust_system_rng_state():
//      every daily new-infection count must be identical, and total S within 1e-6 (relative)
//   2. the same, but with the parameters built by this site's own scenario builder (src/engine.js buildParams, from
//      the Skadi form asset and site/inputs, with R's sampled ages of the introduced infections)
//   3. deterministic mode (every draw replaced by its expectation) against dust2's deterministic = TRUE: max relative
//      difference in daily new infections below 1e-9
// for both the Skadi-built model.json and the hoisted build the site serves (scripts/optimise_model.mjs).
// Writes tests/validation_results.{json,md}; exits 1 on any failure.
//
//   node tests/validate.mjs
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadGenerator, prepareParams, simulate, MontyRandom, DeterministicRandom, Xoshiro256Plus } from "../src/rng.js";
import { buildParams } from "../src/engine.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const models = { "Skadi build (model.json)": "build/stores/prevail/model.json", "served build (hoisted)": "build/model.opt.json" };
const refs = readdirSync(join(root, "tests/reference")).sort();
const rows = [];
let pass = true;
const t0 = Date.now();

for (const [mname, mpath] of Object.entries(models)) {
  const gen = loadGenerator(read(mpath));
  for (const ref of refs) {
    const [iso, disease, R0] = ref.split("_");
    const base = read(`tests/reference/${ref}/shiny_base.json`);   // the Shiny JICVP's inputs for this setting
    const inputs = read(`tests/reference/${ref}/shiny_inputs.json`);
    for (const sc of ["no_change", "change"]) {
      const rp = read(`tests/reference/${ref}/params_${sc}.json`);
      const ex = read(`tests/reference/${ref}/r_exact_${sc}.json`);
      const bytes = Uint8Array.from(ex.rng_state_hex.match(/../g).map((h) => parseInt(h, 16)));
      const n3 = rp.n_age * rp.n_vacc * rp.n_risk;
      const ages = rp.seeded.slice(0, rp.n_age);
      const years = rp.tt_vaccination_coverage.length;
      const coverage = sc === "change" ? 0 : 1;
      const site = buildParams(base, inputs, { R0: +R0, accuracy: 1, exact: true, population: 0, S0: inputs.by_R0[R0].S0, Rpop0: inputs.by_R0[R0].Rpop0 }, {
        days: 365 * years, coverage: Array(years).fill(coverage),
        seeds: [{ day: 0, n: ages.reduce((a, b) => a + b, 0), ages }],
      });
      for (const [pname, params] of [["R parameters", prepareParams(rp)], ["site scenario builder", site]]) {
        const rands = Array.from({ length: ex.n_particles }, (_, p) => new MontyRandom(Xoshiro256Plus.fromBytes(bytes, 32 * p)));
        const out = simulate(gen, params, ex.time, rands, ["new_case", "S"]);
        let identical = true, sOk = true;
        out.new_case.forEach((v, p) => {
          if (v.some((x, i) => x !== ex.new_case[p][i])) identical = false;
          if (out.S[p].some((x, i) => Math.abs(x - ex.S_total[p][i]) > 1e-6 * Math.max(1, ex.S_total[p][i]))) sOk = false;
        });
        const det = read(`tests/reference/${ref}/r_det_${sc}.json`);
        const dd = simulate(gen, params, det.time, [new DeterministicRandom()], ["new_case"]);
        const rel = dd.new_case[0].reduce((m, x, i) => Math.max(m, Math.abs(x - det.new_case[i]) / Math.max(1, det.new_case[i])), 0);
        const ok = identical && sOk && rel < 1e-9;
        if (!ok) pass = false;
        const totals = out.new_case.map((v) => v.reduce((a, b) => a + b, 0));
        rows.push({ model: mname, reference: ref, scenario: sc === "change" ? "RI stopped" : "RI maintained", params: pname,
          particles: ex.n_particles, days: ex.time.length - 1, identical, s_within_1e6: sOk, det_max_rel: rel, total_infections: totals, pass: ok });
        console.log(`${ok ? "PASS" : "FAIL"} ${mname} · ${ref} · ${sc} · ${pname}: daily infections identical=${identical}, S ok=${sOk}, deterministic max rel ${rel.toExponential(1)}`);
      }
    }
  }
}
const nChecks = rows.reduce((a, r) => a + r.particles * r.days, 0);
const summary = `${rows.filter((r) => r.pass).length}/${rows.length} checks passed: ${nChecks.toLocaleString("en-GB")} daily infection counts identical to PREVAIL in R (dust2), ${refs.length} settings, both the Skadi build and the served build, from R's and the site's own parameters`;
const res = { pass, summary, date: new Date().toISOString().slice(0, 10), seconds: (Date.now() - t0) / 1000, references: refs, rows };
writeFileSync(join(root, "tests/validation_results.json"), JSON.stringify(res, null, 2) + "\n");
const md = [
  "# Validation results", "", summary + ".", "",
  "| model | reference | scenario | parameters | identical daily infections | S within 1e-6 | deterministic max rel diff | pass |",
  "|---|---|---|---|---|---|---|---|",
  ...rows.map((r) => `| ${r.model} | ${r.reference} | ${r.scenario} | ${r.params} | ${r.identical} | ${r.s_within_1e6} | ${r.det_max_rel.toExponential(1)} | ${r.pass ? "yes" : "**no**"} |`),
  "", `Generated by \`node tests/validate.mjs\` on ${res.date}.`, "",
].join("\n");
writeFileSync(join(root, "tests/validation_results.md"), md);
console.log(`\n${pass ? "PASS" : "FAIL"}: ${summary} (${res.seconds.toFixed(0)} s)`);
process.exit(pass ? 0 : 1);
