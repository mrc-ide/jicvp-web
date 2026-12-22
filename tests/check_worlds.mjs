// Checks that the tool reads each world the way PREVAIL wrote it: the effective reproduction number the tool computes
// from a world's starting state, with the world's own parameters laid over the form asset (src/engine.js worldBase)
// and the maternal protection the model applies to that state (src/reff.js), equals the `reff` PREVAIL stored in the
// world.
//
// They cannot agree exactly, for two reasons, and the check allows for both, world by world:
//   1. PREVAIL computes `reff` from the unrounded state, with the exposed (E) apart from the infectious (I). The file
//      holds whole people, with E, I and Is together in I0, and six significant figures. Each world's allowance for
//      rounding is the worst case: the sum over every number in S0, I0 and Rpop0 of how much half a person there
//      moves the result, plus half a unit in the sixth significant figure of the stored `reff`, plus what half a unit in
//      the sixth significant figure of the stored R0 moves it (the result is proportional to R0).
//   2. For maternal protection, PREVAIL counts the exposed in a vaccinated stratum as vaccinated mothers and the
//      infectious as infected mothers. The model starts from E = 0 and I = I0, and so treats all of I0 as infected,
//      which is what the tool shows ("I0 as I" below). The stored `reff` must lie between that and counting all of
//      I0 as exposed ("I0 as E"), widened by the rounding allowance.
// It also prints the plain relative difference of the tool's number from the stored one.
//
//   node tests/check_worlds.mjs [PSE_measles ...]     (default: every inputs file in site/inputs)
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { worldBase } from "../src/engine.js";
import { reproduction, maternalProtection } from "../src/reff.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
// half a unit in the sixth significant figure of a stored number
const halfUnit = (x) => 0.5 * 10 ** (Math.floor(Math.log10(Math.abs(x))) - 5);

/** the tool's effective reproduction number for a starting state, with vaccine and maternal protection from
 *  `params`. maternal: "I" (the model's view: I0 is infectious), "E" (I0 counted as exposed) or false (none) */
export function stateReff(params, inputs, R0, { S0, I0, Rpop0 }, maternal = "I") {
  const { n_age: nAge, n_vacc: nVacc } = inputs.dims;
  const N = new Float64Array(nAge);
  for (let e = 0; e < nAge * nVacc; e++) N[e % nAge] += S0[e] + Rpop0[e] + I0[e];
  const comp = maternal === "E" ? { S: S0, E: I0, R: Rpop0 } : { S: S0, I: I0, R: Rpop0 };
  const q = maternal ? maternalProtection(comp, params, nAge, nVacc) : null;
  return reproduction({ S: S0, N, prot: params.age_vaccination_beta_modifier, contact: params.contact_matrix, nAge, nVacc, R0, maternal: q });
}
const state = (w) => ({ S0: w.S0, I0: w.I0 ?? new Array(w.S0.length).fill(0), Rpop0: w.Rpop0 });
export const worldReff = (params, inputs, w, maternal = "I") => stateReff(params, inputs, w.R0, state(w), maternal);

/** worst-case change in the tool's number from rounding every count in the state by half a person */
function roundingBound(params, inputs, w) {
  const st = { S0: Float64Array.from(w.S0), I0: Float64Array.from(state(w).I0), Rpop0: Float64Array.from(w.Rpop0) };
  const x = stateReff(params, inputs, w.R0, st);
  let b = 0;
  for (const A of Object.values(st)) for (let e = 0; e < A.length; e++) {
    A[e] += 0.5;
    b += Math.abs(stateReff(params, inputs, w.R0, st) - x);
    A[e] -= 0.5;
  }
  return b;
}

const args = process.argv.slice(2);
const keys = args.length ? args : readdirSync(join(root, "site/inputs")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
let fail = 0, checked = 0, nWorlds = 0, worstAll = 0;
for (const k of keys) {
  const inputs = read(`site/inputs/${k}.json`);
  const [iso, disease] = k.split("_");
  const base = read(`stores/prevail/formAssets/${iso.toLowerCase()}__${disease}.json`);
  if (!inputs.worlds.some((w) => "params" in w)) { console.log(`FAIL ${k}: no world has its own params (not written by PREVAIL::write_jicvp_inputs); a skipped file counts as a failure`); fail++; checked++; continue; }
  let worst = 0, worstBase = 0, worstNoMat = 0, outside = 0, under1e5 = 0;
  for (const w of inputs.worlds) {
    const p = worldBase(base, w);
    const rel = (x) => Math.abs(x - w.reff) / w.reff;
    const a = worldReff(p, inputs, w, "I"), b = worldReff(p, inputs, w, "E");
    const tol = roundingBound(p, inputs, w) + halfUnit(w.reff) + w.reff * halfUnit(w.R0) / w.R0;
    if (w.reff < Math.min(a, b) - tol || w.reff > Math.max(a, b) + tol) outside++;
    if (rel(a) < 1e-5) under1e5++;
    worst = Math.max(worst, rel(a));
    worstBase = Math.max(worstBase, rel(worldReff(base, inputs, w)));
    worstNoMat = Math.max(worstNoMat, rel(worldReff(p, inputs, w, false)));
  }
  checked++;
  nWorlds += inputs.worlds.length;
  worstAll = Math.max(worstAll, worst);
  const ok = outside === 0;
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${k}: ${inputs.worlds.length} worlds, ${outside} outside the allowance; largest relative difference ${worst.toExponential(2)} (${under1e5} worlds within 1e-5); ` +
    `${worstBase.toExponential(2)} with the form asset's parameters alone, ${worstNoMat.toExponential(2)} without maternal protection`);
  if (k === "PSE_measles" || args.length) {
    for (const i of [0, 1, 2, Math.floor(inputs.worlds.length / 2), inputs.worlds.length - 1]) {
      const w = inputs.worlds[i], p = worldBase(base, w);
      console.log(`       world ${i + 1}: R0 ${w.R0.toFixed(3)}, stored reff ${w.reff.toFixed(6)}, tool ${worldReff(p, inputs, w).toFixed(6)} (I0 as E ${worldReff(p, inputs, w, "E").toFixed(6)}; form asset's parameters ${worldReff(base, inputs, w).toFixed(6)}; without maternal protection ${worldReff(p, inputs, w, false).toFixed(6)})`);
    }
  }
}
console.log(`${checked - fail}/${checked} settings (${nWorlds} worlds): the tool's R today matches PREVAIL's for every world, within rounding; largest relative difference ${worstAll.toExponential(2)}`);
if (fail) process.exit(1);
