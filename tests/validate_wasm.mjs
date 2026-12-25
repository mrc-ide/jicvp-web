// Validation of the WebAssembly model (build/model.wasm, src/fastsim.js) against PREVAIL in R and against the
// JavaScript model it was generated from.
//
// For each reference in tests/reference/<ISO>_<disease>_w<world>/, both scenarios, from the parameters R ran and from
// the site's own scenario builder (exactly the cases of tests/validate.mjs):
//   1. each particle started from R's xoshiro256+ state: every daily new-infection count identical to R, total S
//      within 1e-6 (relative)
//   2. deterministic mode against dust2's deterministic = TRUE: max relative difference in daily new infections
//      below 1e-9
//   3. against the JavaScript model under dust2-js (particle 0, and deterministic): every element of the state
//      bit-identical on every day
//   4. stepping several days at once, and with the { reff } option the engine passes (which does nothing now that
//      the model has no Reff output), leaves the state bit-identical
// plus: { seed } gives the stream of Xoshiro256Plus.fromSeed(seed). Then timings, PSE measles, 3-year run, warm.
// Exits 1 on any failure.
//
//   node scripts/wasm_build.mjs build/model.opt.json build/model.wasm && node tests/validate_wasm.mjs [model.wasm]
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { System } from "@reside-ic/dust2";
import { loadGenerator, prepareParams, MontyRandom, DeterministicRandom, Xoshiro256Plus } from "../src/rng.js";
import { buildParams, runScenario } from "../src/engine.js";
import { scenario } from "../data-raw/reference_params.mjs";
import { FastSim } from "../src/fastsim.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const wasmPath = process.argv[2] ?? join(root, "build/model.wasm");
if (!existsSync(wasmPath)) {
  console.error(`${wasmPath} not found: run  node scripts/wasm_build.mjs build/model.opt.json build/model.wasm`);
  process.exit(1);
}
const mod = await FastSim.compile(readFileSync(wasmPath));
const gen = loadGenerator(read("build/model.opt.json"));
console.log(`model: ${wasmPath} (${readFileSync(wasmPath).length} bytes), generated from ${mod.meta.source}\n`);

const jsSystem = (params, random) => {
  const sys = System.createDiscrete(gen, params, 0, 1, 1, undefined, random);
  sys.setStateInitial();
  return sys;
};
// number of state elements that differ (bitwise, NaN equal to NaN) between a dust2-js system and a fastsim
const stateDiff = (sys, sim, skip = -1) => {
  const a = sys.state.getParticle(0), b = sim.state;
  let n = 0;
  for (let i = 0; i < b.length; i++) if (i !== skip && !Object.is(a.get(i), b[i])) n++;
  return n;
};

const refs = readdirSync(join(root, "tests/reference")).sort();
const pseRef = refs.find((r) => /^PSE_measles_w\d+$/.test(r));
let pass = true, nChecks = 0, nRows = 0, nPass = 0;
const t0 = Date.now();
for (const ref of refs) {
  const cs = read(`tests/reference/${ref}/case.json`);
  const base = read(`stores/prevail/formAssets/${cs.iso.toLowerCase()}__${cs.disease}.json`);
  const inputs = read(`site/inputs/${cs.iso}_${cs.disease}.json`);
  for (const sc of ["no_change", "change"]) {
    const rp = read(`tests/reference/${ref}/params_${sc}.json`);
    const ex = read(`tests/reference/${ref}/r_exact_${sc}.json`);
    const det = read(`tests/reference/${ref}/r_det_${sc}.json`);
    const bytes = Uint8Array.from(ex.rng_state_hex.match(/../g).map((h) => parseInt(h, 16)));
    const site = buildParams(base, inputs, inputs.worlds[cs.world], scenario(sc, cs.seed_ages, cs.r0_factor));
    for (const [pname, params] of [["R parameters", prepareParams(rp)], ["site scenario builder", site]]) {
      // 1. against R, particle by particle
      let identical = true, sOk = true;
      for (let p = 0; p < ex.n_particles; p++) {
        const sim = mod.create(params, { rng: bytes.slice(32 * p, 32 * p + 32) });
        for (let t = 0; t < ex.time.length; t++) {
          if (t > 0) sim.step(ex.time[t] - ex.time[t - 1]);
          if (sim.total("new_case") !== ex.new_case[p][t]) identical = false;
          if (Math.abs(sim.total("S") - ex.S_total[p][t]) > 1e-6 * Math.max(1, ex.S_total[p][t])) sOk = false;
          nChecks++;
        }
      }
      // 2. deterministic against R
      const dsim = mod.create(params, { rng: "deterministic" });
      let rel = 0;
      for (let t = 0; t < det.time.length; t++) {
        if (t > 0) dsim.step(det.time[t] - det.time[t - 1]);
        rel = Math.max(rel, Math.abs(dsim.total("new_case") - det.new_case[t]) / Math.max(1, det.new_case[t]));
      }
      // 3. against the JavaScript model, whole state, every day; 4. stepping in blocks
      const days = ex.time[ex.time.length - 1];
      const rngOf = () => bytes.slice(0, 32);
      const js = jsSystem(params, new MontyRandom(Xoshiro256Plus.fromBytes(bytes, 0)));
      const jsDet = jsSystem(params, new DeterministicRandom());
      const w = mod.create(params, { rng: rngOf() }), wDet = mod.create(params, { rng: "deterministic" });
      const wOff = mod.create(params, { rng: rngOf() }), wLast = mod.create(params, { rng: rngOf() });
      let diffs = stateDiff(js, w) + stateDiff(jsDet, wDet), skipDiffs = 0;
      for (let d = 1; d <= days; d++) {
        js.runToTime(d);
        jsDet.runToTime(d);
        w.step(1);
        wDet.step(1);
        wOff.step(1, { reff: false });
        diffs += stateDiff(js, w) + stateDiff(jsDet, wDet);
        skipDiffs += stateDiff(js, wOff);
        if (d % 7 === 0) {
          wLast.step(7, { reff: "last" });
          skipDiffs += stateDiff(js, wLast);
        }
      }
      const rngA = w.rngState(), rngB = wOff.rngState(); // the random number stream is the same too
      const sameRng = rngA.every((b, i) => b === rngB[i]) ? 0 : 1;

      const ok = identical && sOk && rel < 1e-9 && diffs === 0 && skipDiffs === 0 && sameRng === 0;
      if (!ok) pass = false;
      nRows++;
      if (ok) nPass++;
      console.log(`${ok ? "PASS" : "FAIL"} ${ref} · ${sc} · ${pname}: vs R daily infections identical=${identical}, S ok=${sOk}, ` +
        `deterministic max rel ${rel.toExponential(1)}; vs JS state elements differing=${diffs}, stepping in blocks=${skipDiffs + sameRng}`);
    }
  }
}

// the R0 factor through the engine's run loop, WebAssembly against JavaScript: with the factor the two give the same
// runs (every daily infection count and R today), and the factor does move the result (R today by the factor, to 1e-8:
// src/reff.js finds the dominant eigenvalue by iteration)
for (const [iso, disease, f] of [["PSE", "measles", 1.4], ["AFG", "diphtheria", 0.7]]) {
  const base = read(`stores/prevail/formAssets/${iso.toLowerCase()}__${disease}.json`), inputs = read(`site/inputs/${iso}_${disease}.json`);
  const sc = { days: 365, coverage: [1], seeds: [{ day: 0, n: 10 }], r0Factor: f };
  const w = runScenario({ wasm: mod }, base, inputs, sc, { to: 3 }), j = runScenario({ generator: gen }, base, inputs, sc, { to: 3 });
  const plain = runScenario({ wasm: mod }, base, inputs, { ...sc, r0Factor: undefined }, { to: 3 });
  const same = w.every((r, i) => r.inc.every((v, d) => v === j[i].inc[d]) && r.reff.every((v, k) => v === j[i].reff[k]) && r.R0 === j[i].R0);
  const moved = w.every((r, i) => Math.abs(r.reff[0] / plain[i].reff[0] - f) < 1e-8) && w.some((r, i) => r.total !== plain[i].total);
  if (!same || !moved) pass = false;
  console.log(`${same && moved ? "PASS" : "FAIL"} R0 factor ${f} · ${iso} ${disease}: WebAssembly = JavaScript on every daily count and R today (${same}); R today scaled by the factor and results moved (${moved})`);
}

// { seed }: the stream of Xoshiro256Plus.fromSeed(seed)
{
  const params = prepareParams(read(`tests/reference/${pseRef}/params_change.json`));
  let diffs = 0;
  for (const seed of [1, 42, 20240117, 2 ** 40 + 3]) {
    const js = jsSystem(params, new MontyRandom(Xoshiro256Plus.fromSeed(seed)));
    const w = mod.create(params, { rng: { seed } });
    js.runToTime(400);
    w.step(400);
    diffs += stateDiff(js, w);
  }
  const ok = diffs === 0;
  if (!ok) pass = false;
  console.log(`${ok ? "PASS" : "FAIL"} { seed } reproduces Xoshiro256Plus.fromSeed: state elements differing after 400 days = ${diffs}`);
}
console.log(`\n${pass ? "PASS" : "FAIL"}: ${nPass}/${nRows} cases; ${nChecks.toLocaleString("en-GB")} daily infection counts compared with PREVAIL in R (dust2), ` +
  `and the whole state with the JavaScript model on every day (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);

// ---------------------------------------------------------------------------------------------------------
// Timing: PSE measles (the reference world), RI stopped, 3 years, one thread, best of several warm runs
{
  const DAYS = 1095;
  const params = prepareParams(read(`tests/reference/${pseRef}/params_change.json`));
  const ex = read(`tests/reference/${pseRef}/r_exact_change.json`);
  const bytes = Uint8Array.from(ex.rng_state_hex.match(/../g).map((h) => parseInt(h, 16)));
  const rngOf = (r) => bytes.slice(32 * (r % 4), 32 * (r % 4) + 32);
  const best = (f, reps) => {
    let b = Infinity;
    for (let r = 0; r < reps; r++) { const t = performance.now(); f(r); b = Math.min(b, performance.now() - t); }
    return b;
  };
  const jsRun = (r) => { const sys = jsSystem(params, new MontyRandom(Xoshiro256Plus.fromBytes(bytes, 32 * (r % 4)))); for (let d = 1; d <= DAYS; d++) sys.runToTime(d); };
  const wasmRun = (chunk, opt, rng) => (r) => { const sim = mod.create(params, { rng: rng ?? rngOf(r) }); for (let d = chunk; d <= DAYS; d += chunk) sim.step(chunk, opt); };
  const rows = [["JavaScript, dust2-js (current path), daily steps", best(jsRun, 8)]];
  for (let i = 0; i < 10; i++) wasmRun(1, {})(i);
  rows.push(["WebAssembly, daily steps", best(wasmRun(1, {}), 30)]);
  rows.push(["WebAssembly, weekly steps", best(wasmRun(7, {}), 30)]);
  rows.push(['WebAssembly, weekly steps ({ reff: "last" }, as the engine calls it)', best(wasmRun(7, { reff: "last" }), 30)]);
  rows.push(["WebAssembly, weekly steps ({ reff: false }, as the engine calls it)", best(wasmRun(7, { reff: false }), 30)]);
  rows.push(["WebAssembly, deterministic, weekly steps", best(wasmRun(7, {}, "deterministic"), 30)]);
  const create = best(() => mod.create(params, { rng: rngOf(0) }), 200);
  console.log(`Timing (PSE measles, ${DAYS} daily steps, state length ${mod.create(params, { rng: rngOf(0) }).length}, node ${process.version}):`);
  for (const [name, t] of rows) console.log(`  ${(t / DAYS).toFixed(4)} ms/step  ${t.toFixed(1).padStart(6)} ms/run  x${(rows[0][1] / t).toFixed(2).padStart(5)}  ${name}`);
  console.log(`  create(): ${create.toFixed(3)} ms per sim (instantiate, copy parameters, initial state)`);
  // for the page's build stamp (scripts/build.mjs)
  writeFileSync(join(root, "tests/validation_wasm_results.json"), JSON.stringify({
    pass, cases: nRows, passed: nPass, daily_counts: nChecks, date: new Date().toISOString().slice(0, 10),
    summary: `${nPass}/${nRows} cases: the WebAssembly model gives the same ${nChecks.toLocaleString("en-GB")} daily infection counts as PREVAIL in R (dust2) and the same state as the JavaScript model on every day`,
    speedup_over_javascript: +(rows[0][1] / rows[4][1]).toFixed(1),
  }, null, 2) + "\n");
}
process.exit(pass ? 0 : 1);
