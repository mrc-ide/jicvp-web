// A lean stepping loop for the Skadi-built model. It calls the generated buildParams / buildInternal / initial /
// update directly on two Float64Arrays that are swapped each step, instead of going through dust2-js's System, which
// copies the state into fresh arrays twice per particle per step. The generated code and the random numbers are the
// same, so results are bit-identical to dust2-js (tests/validate.mjs checks both paths against R).
//
//   const sim = new Sim(generator, params, random);   // random: MontyRandom | DeterministicRandom (src/rng.js)
//   sim.step(7);                                      // 7 daily steps
//   sim.state                                         // Float64Array, dust2 packing order; sim.idx.S = {start, length}
//
// By default the model's own "Reff" block (a next-generation matrix rebuilt every step, the most expensive equation)
// is skipped: the site computes the reproduction number from the state when it needs it (src/reff.js). Pass
// { modelReff: true } to run it. The choice is fixed for the life of a Sim on purpose: switching the block on late in
// a long run makes V8 de-optimise the (very large) generated function, which crashed node in testing.
import { System } from "@reside-ic/dust2";

// dust2-js keeps the `imports` object it hands to generated code (array sums, interpolation, parameter readers)
// private, so borrow it once by letting a System build a throwaway copy of the parameters.
let IMPORTS = null;
function getImports(generator, params) {
  if (!IMPORTS) {
    const probe = { ...generator, buildParams(imports, p) { IMPORTS = imports; return generator.buildParams(imports, p); } };
    System.createDiscrete(probe, params, 0, 1, 1, undefined, { binomial: () => 0 });
  }
  return IMPORTS;
}

export class Sim {
  constructor(generator, params, random, { time = 0, modelReff = false } = {}) {
    this.gen = generator;
    this.imports = getImports(generator, params);
    this.p = generator.buildParams(this.imports, params);
    this.internal = generator.buildInternal(this.imports, this.p);
    this.internal.__skipReff = !modelReff;
    const packing = this.p.odin.packing;
    this.n = packing.length;
    this.state = new Float64Array(this.n);
    this.next = new Float64Array(this.n);
    this.random = random;
    this.time = time;
    this.idx = {};
    for (const [k, v] of Object.entries(packing.idx ?? packing._idx)) this.idx[k] = { start: v.start, length: v.length ?? 1 };
    generator.initial(this.imports, time, this.p, this.internal, this.state, random);
  }

  /** advance n daily steps */
  step(n = 1) {
    const { gen, imports, p, internal, random } = this;
    for (let i = 0; i < n; i++) {
      gen.update(imports, this.time, 1, this.state, p, internal, this.next, random);
      const s = this.state;
      this.state = this.next;
      this.next = s;
      this.time += 1;
    }
  }

  /** sum of a state variable's elements */
  total(name) {
    const { start, length } = this.idx[name];
    let s = 0;
    for (let e = start; e < start + length; e++) s += this.state[e];
    return s;
  }
}
