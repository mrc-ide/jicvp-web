// Validation: the browser model reproduces PREVAIL in R (dust2/C++) draw for draw.
//
// For each reference in tests/reference/<ISO>_<disease>_w<world>/ (one fitted world of site/inputs, 3 years, 10
// infections introduced on day 0, routine immunisation stopped ("change") or maintained ("no_change"); the parameters
// written by data-raw/reference_params.mjs and run in R by data-raw/reference_runs.R with PREVAIL's model):
//   1. the parameters R ran + each particle's xoshiro256+ state from dust2::dust_system_rng_state():
//      every daily new-infection count must be identical, and total S within 1e-6 (relative)
//   2. the same, with the parameters this site's scenario builder builds now (src/engine.js buildParams, from the
//      Skadi form asset and site/inputs), which must also equal the ones R ran
//   3. deterministic mode (every draw replaced by its expectation) against dust2's deterministic = TRUE: max relative
//      difference in daily new infections below 1e-9
// for both the Skadi-built model.json and the hoisted build the site serves (scripts/optimise_model.mjs).
// Cases whose folder ends _r0x<factor> multiply the fitted run's R0 by that factor (the explorer's R0 slider, the
// scenario's r0Factor): R ran R0 = the run's own R0 x factor, with the same starting state, and 1 and 2 above check that
// the site's builder gives exactly that. After the loop, the reproduction number today (src/reff.js) is checked to scale
// by the factor, and the starting state not to move.
// Writes tests/validation_results.{json,md}; exits 1 on any failure.
//
//   node tests/validate.mjs
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadGenerator, prepareParams, simulate, MontyRandom, DeterministicRandom, Xoshiro256Plus } from "../src/rng.js";
import { buildParams, runScenario } from "../src/engine.js";
import { scenario } from "../data-raw/reference_params.mjs";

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
    const cs = read(`tests/reference/${ref}/case.json`);
    const base = read(`stores/prevail/formAssets/${cs.iso.toLowerCase()}__${cs.disease}.json`);
    const inputs = read(`site/inputs/${cs.iso}_${cs.disease}.json`);
    for (const sc of ["no_change", "change"]) {
      const rp = read(`tests/reference/${ref}/params_${sc}.json`);
      const ex = read(`tests/reference/${ref}/r_exact_${sc}.json`);
      const bytes = Uint8Array.from(ex.rng_state_hex.match(/../g).map((h) => parseInt(h, 16)));
      const site = buildParams(base, inputs, inputs.worlds[cs.world], scenario(sc, cs.seed_ages, cs.r0_factor));
      const sameParams = JSON.stringify(JSON.parse(JSON.stringify(site))) === JSON.stringify(rp);
      const world = inputs.worlds[cs.world];
      if (cs.r0_factor && !(site.R0.length === 1 && site.R0[0] === world.R0 * cs.r0_factor)) { pass = false; console.log(`FAIL ${ref} · ${sc}: R0 is not the fitted run's R0 times ${cs.r0_factor}`); }
      if (!sameParams) { pass = false; console.log(`FAIL ${ref} · ${sc}: the site's scenario builder no longer gives the parameters R ran`); }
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
        rows.push({ model: mname, reference: ref, maternal_protection: +cs.maternal_protection.toFixed(4), same_params: sameParams, scenario: sc === "change" ? "RI stopped" : "RI maintained", params: pname,
          particles: ex.n_particles, days: ex.time.length - 1, identical, s_within_1e6: sOk, det_max_rel: rel, total_infections: totals, pass: ok });
        console.log(`${ok ? "PASS" : "FAIL"} ${mname} · ${ref} · ${sc} · ${pname}: daily infections identical=${identical}, S ok=${sOk}, deterministic max rel ${rel.toExponential(1)}`);
      }
    }
  }
}
// the R0 factor on its own, through the engine's run loop: starting state untouched, R0 scaled by exactly the factor, R today by
// the factor to 1e-8 (src/reff.js finds the dominant eigenvalue by iteration), the fitted R0 reported unscaled, and a factor
// of 1 (or none) the same as before
{
  const model = { generator: loadGenerator(read(models["served build (hoisted)"])) };
  for (const [iso, disease, f] of [["PSE", "measles", 0.7], ["SDN", "pertussis", 1.4]]) {
    const base = read(`stores/prevail/formAssets/${iso.toLowerCase()}__${disease}.json`), inputs = read(`site/inputs/${iso}_${disease}.json`);
    const sc = { days: 56, coverage: [1], seeds: [{ day: 0, n: 10 }] };
    const a = runScenario(model, base, inputs, sc, { to: 3 }), b = runScenario(model, base, inputs, { ...sc, r0Factor: f }, { to: 3 }), one = runScenario(model, base, inputs, { ...sc, r0Factor: 1 }, { to: 3 });
    const w = inputs.worlds[a[0].world];
    const start = (x) => JSON.stringify(["S0", "Rpop0", "I0"].map((k) => buildParams(base, inputs, w, x, () => 0.5)[k]));
    const ok = a.every((r, i) => b[i].world === r.world && b[i].R0 === r.R0 * f && b[i].R0fit === r.R0 && Math.abs(b[i].reff[0] / r.reff[0] - f) < 1e-8 && one[i].R0 === r.R0 && one[i].inc.every((v, d) => v === r.inc[d]))
      && start(sc) === start({ ...sc, r0Factor: f });
    if (!ok) pass = false;
    console.log(`${ok ? "PASS" : "FAIL"} R0 factor ${f} · ${iso} ${disease}: starting state unchanged, R0 scaled by exactly the factor, R today by the factor, factor 1 identical to none`);
  }
}
const nChecks = rows.reduce((a, r) => a + r.particles * r.days, 0);
const summary = `${rows.filter((r) => r.pass).length}/${rows.length} checks passed: ${nChecks.toLocaleString("en-GB")} daily infection counts identical to PREVAIL in R (dust2), ${refs.length} fitted runs (${refs.join(", ")}), both the Skadi build and the served build, from the parameters R ran and the site's own`;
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
