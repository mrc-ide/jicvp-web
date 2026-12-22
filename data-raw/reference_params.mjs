// Writes the exact model parameters the site's engine passes to the model for a few chosen worlds and scenarios, so
// that data-raw/reference_runs.R can run the same parameters through PREVAIL in R (dust2) and tests/validate.mjs and
// tests/validate_wasm.mjs can compare the two draw for draw.
//
// Each case is a country x disease, one of its fitted worlds (site/inputs/<ISO>_<disease>.json, with the world's
// own `params` laid over the form asset, src/engine.js worldBase) and two scenarios, 3 years with 10 infections
// introduced on day 0 on top of those already circulating: routine immunisation maintained ("no_change") and stopped
// ("change"). The world is the one with the median `reff`; the case records its index and its maternal protection.
// SCALED adds cases with every R0 from now on multiplied by a factor (the explorer's R0 slider, scenario `r0Factor`):
// the same world and starting state, `R0 = world.R0 * factor`; the case records `r0_factor`.
//
// Writes tests/reference/<ISO>_<disease>_w<world>/case.json and params_<scenario>.json.
//
//   node data-raw/reference_params.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildParams, worldBase } from "../src/engine.js";
import { maternalProtection } from "../src/reff.js";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));

// GBR and PSE measles (maternal protection matters most), one diphtheria and one pertussis setting
const CASES = [["GBR", "measles"], ["PSE", "measles"], ["AFG", "diphtheria"], ["SDN", "pertussis"]];
const YEARS = 3, SEEDS = 10;
// [country, disease, factor]: below and above 1, in all three diseases
const SCALED = [["PSE", "measles", 0.7], ["GBR", "measles", 1.4], ["AFG", "diphtheria", 1.4], ["SDN", "pertussis", 0.7]];

export const scenario = (sc, ages, r0Factor = 1) => ({
  days: 365 * YEARS,
  coverage: Array(YEARS).fill(sc === "change" ? 0 : 1),
  seeds: [{ day: 0, n: ages.reduce((a, b) => a + b, 0), ages }],
  ...(r0Factor !== 1 ? { r0Factor } : {}),
});

/** the world with the median reff (weighted) */
function medianWorld(worlds) {
  const order = worlds.map((_, i) => i).sort((a, b) => worlds[a].reff - worlds[b].reff);
  const tot = worlds.reduce((a, w) => a + w.w, 0);
  let acc = 0;
  for (const i of order) { acc += worlds[i].w; if (acc >= tot / 2) return i; }
  return order.at(-1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [iso, disease, factor = 1] of [...CASES, ...SCALED]) {
    const inputs = read(`site/inputs/${iso}_${disease}.json`);
    const form = read(`stores/prevail/formAssets/${iso.toLowerCase()}__${disease}.json`);
    const wi = medianWorld(inputs.worlds), world = inputs.worlds[wi];
    const { n_age: nAge, n_vacc: nVacc } = inputs.dims;
    const p = worldBase(form, world);
    const maternal = maternalProtection({ S: world.S0, I: world.I0, R: world.Rpop0 }, p, nAge, nVacc)[0];
    // the ages of the introduced infections: in proportion to the population, largest remainders
    const wts = inputs.seed_age_weights, raw = wts.map((x) => x * SEEDS), ages = raw.map(Math.floor);
    const order = raw.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
    for (let k = 0; ages.reduce((a, b) => a + b, 0) < SEEDS; k++) ages[order[k][1]]++;
    const dir = join(root, "tests/reference", `${iso}_${disease}_w${wi + 1}${factor === 1 ? "" : `_r0x${factor}`}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "case.json"), JSON.stringify({ iso, disease, world: wi, R0: world.R0, reff: world.reff, maternal_protection: maternal, years: YEARS, seed_ages: ages, ...(factor === 1 ? {} : { r0_factor: factor }) }, null, 1) + "\n");
    for (const sc of ["no_change", "change"]) {
      const params = buildParams(form, inputs, world, scenario(sc, ages, factor));
      writeFileSync(join(dir, `params_${sc}.json`), JSON.stringify(params));
    }
    console.log(`${iso} ${disease}${factor === 1 ? "" : ` x${factor}`}: world ${wi + 1} of ${inputs.worlds.length}, R0 ${world.R0}, reff ${world.reff}, maternal protection of the youngest age group ${maternal.toFixed(4)}, introduced by age ${ages.join(" ")}`);
  }
}
