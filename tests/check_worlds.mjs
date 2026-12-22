// Checks that the tool reads each world the way PREVAIL wrote it: the effective reproduction number the tool computes
// from a world's starting state, with the world's own parameters laid over the form asset (src/engine.js worldBase,
// src/reff.js), equals the `reff` PREVAIL stored in the world. PREVAIL computes it from the unrounded state and the
// file holds whole people, so the two agree to rounding, not exactly.
//
//   node tests/check_worlds.mjs [PSE_measles ...]     (default: every inputs file in site/inputs)
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { worldBase } from "../src/engine.js";
import { reproduction } from "../src/reff.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const TOL = 1e-4; // relative

/** the tool's effective reproduction number for a world's starting state, with protection from `params` */
export function worldReff(params, inputs, w) {
  const { n_age: nAge, n_vacc: nVacc } = inputs.dims;
  const N = new Float64Array(nAge);
  for (let e = 0; e < nAge * nVacc; e++) N[e % nAge] += w.S0[e] + w.Rpop0[e] + (w.I0?.[e] ?? 0);
  return reproduction({ S: w.S0, N, prot: params.age_vaccination_beta_modifier, contact: params.contact_matrix, nAge, nVacc, R0: w.R0 });
}

const args = process.argv.slice(2);
const keys = args.length ? args : readdirSync(join(root, "site/inputs")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
let fail = 0, checked = 0;
for (const k of keys) {
  const inputs = read(`site/inputs/${k}.json`);
  const [iso, disease] = k.split("_");
  const base = read(`stores/prevail/formAssets/${iso.toLowerCase()}__${disease}.json`);
  if (!inputs.worlds.some((w) => "params" in w)) { console.log(`FAIL ${k}: no world has its own params (not written by PREVAIL::write_jicvp_inputs); a skipped file counts as a failure`); fail++; checked++; continue; }
  let worst = 0, worstBase = 0;
  for (const w of inputs.worlds) {
    const rel = (x) => Math.abs(x - w.reff) / Math.max(w.reff, 1e-9);
    worst = Math.max(worst, rel(worldReff(worldBase(base, w), inputs, w)));
    worstBase = Math.max(worstBase, rel(worldReff(base, inputs, w)));
  }
  checked++;
  const ok = worst < TOL;
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${k}: ${inputs.worlds.length} worlds, largest relative difference ${worst.toExponential(2)} with each world's params (${worstBase.toExponential(2)} with the form asset's alone)`);
  if (k === "PSE_measles" || args.length) {
    for (const i of [0, 1, 2, Math.floor(inputs.worlds.length / 2), inputs.worlds.length - 1]) {
      const w = inputs.worlds[i];
      console.log(`       world ${i + 1}: R0 ${w.R0.toFixed(3)}, stored reff ${w.reff.toFixed(6)}, tool ${worldReff(worldBase(base, w), inputs, w).toFixed(6)} (form asset's protection: ${worldReff(base, inputs, w).toFixed(6)})`);
    }
  }
}
console.log(`${checked - fail}/${checked} settings: the tool's R today matches PREVAIL's for every world`);
if (fail) process.exit(1);
