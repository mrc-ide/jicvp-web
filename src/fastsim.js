// Runs the WebAssembly build of the odin2 model (build/model.wasm, made by scripts/wasm_build.mjs from the
// odin-generated JavaScript). Same numbers as the JavaScript model under dust2-js, draw for draw: see
// tests/validate_wasm.mjs. Works in node and in a (classic or module) Web Worker; no imports.
//
//   const mod = await FastSim.compile(wasmBytes);   // once per worker (bytes, a Response, or a WebAssembly.Module)
//   const sim = mod.create(params, { rng });        // params: the object dust2-js would get (see engine.js buildParams)
//     rng: Uint8Array(32)     one particle of dust2::dust_system_rng_state() (little-endian xoshiro256+ state)
//          { seed: number }   the same stream as Xoshiro256Plus.fromSeed(seed) in src/rng.js
//          "deterministic"    every draw replaced by its expectation (DeterministicRandom in src/rng.js)
//   sim.step(7);                    // 7 daily steps inside WebAssembly
//   sim.step(6, { reff: false });   // for a model with a Reff output (PREVAIL up to 0.2.0): skip the
//   sim.step(1);                    // next-generation-matrix block, Reff keeps its previous value until a step that
//                                   // computes it; or sim.step(7, { reff: "last" }). The current model has none.
//   sim.time                        // current time
//   sim.state                       // Float64Array view of the current state (dust2 packing order); re-read after step()
//   sim.layout                      // { S: { start, length }, ... }
//   sim.total("new_case")           // sum of a state variable
//   sim.dispose()                   // optional: hand the sim's WebAssembly instance back for the next create()
//
// Memory: each live sim has its own WebAssembly.Instance (the compiled code is shared through the Module) whose
// linear memory holds, after the module's own data: the i32 and f64 tables the generated code reads its dimensions,
// offsets, pointers and scalar parameters from, the array parameters, the internal arrays and two state buffers.
// An instance is small (a few 64 KiB pages), but engines reserve a lot of address space for each, so a worker that
// runs thousands of particles should dispose() each sim when it has read what it needs (otherwise the instances are
// left to the garbage collector, which also works).

const SECTION = "odin_fastsim";

const isNil = (x) => x === null || x === undefined;

function readMeta(module) {
  const sec = WebAssembly.Module.customSections(module, SECTION);
  if (sec.length !== 1) throw new Error(`not a fastsim model: expected one "${SECTION}" custom section, found ${sec.length}`);
  const meta = JSON.parse(new TextDecoder().decode(sec[0]));
  if (meta.format !== 1) throw new Error(`unsupported fastsim format ${meta.format}`);
  return meta;
}

// Xoshiro256Plus.fromSeed() of src/rng.js, as 32 little-endian bytes
export function seedBytes(seed) {
  const M = 0xffffffffffffffffn;
  let x = BigInt.asUintN(64, BigInt(seed));
  const out = new Uint8Array(32);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) {
    x = (x + 0x9e3779b97f4a7c15n) & M;
    let z = x;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M;
    z = z ^ (z >> 31n);
    view.setBigUint64(8 * i, z, true);
  }
  return out;
}

const ENV_FIXED = {
  log: Math.log,
  binomial_error(n, p) { throw new Error(`Invalid call to binomial with n = ${n}, p = ${p}`); },
  interpolate_error(t, first) { throw new Error(`Tried to interpolate at time t = ${t}, which is before first time (${first})`); },
  abort() { throw new Error("wasm abort"); },
};

export class FastSimModule {
  constructor(module) {
    this.module = module; // a WebAssembly.Module: can be posted to other workers and passed to FastSim.compile there
    this.meta = readMeta(module);
    this.env = { ...ENV_FIXED };
    for (const f of this.meta.hostMath) this.env[f] = Math[f];
    this._pool = []; // instances handed back by Sim.dispose()
  }

  create(params, options = {}) {
    return new Sim(this, params, options);
  }
}

class Sim {
  constructor(mod, params, { rng, time = 0, dt = 1 } = {}) {
    const meta = mod.meta;
    // ---- parameters, read as dust2-js's imports.io does
    const ints = {}, reals = {};
    const scalar = (name, def) => {
      const v = params[name];
      if (isNil(v) && isNil(def)) throw new Error(`'${name}' must not be a missing value`);
      const x = isNil(v) ? def : v;
      if (typeof x !== "number") throw new Error(`'${name}' must be a scalar`);
      return x;
    };
    for (const { name, default: def } of meta.ints) {
      ints[name] = scalar(name, def);
      if (!Number.isInteger(ints[name])) throw new Error(`'${name}' must be an integer`);
    }
    for (const { name, default: def } of meta.reals) reals[name] = scalar(name, def);
    const shapes = meta.shapes.map((s) => s.map((d) => (typeof d === "number" ? d : ints[d])));
    const sizes = shapes.map((s) => s.reduce((a, b) => a * b, 1));
    const arrays = {};
    for (const a of meta.arrays) {
      const v = params[a.name];
      if (isNil(v) || v.length !== sizes[a.shape]) throw new Error(`Expected '${a.name}' to have size ${sizes[a.shape]} but got ${isNil(v) ? "nothing" : v.length}`);
      arrays[a.name] = a;
    }
    for (const it of meta.interpolators) {
      const tt = params[it.tt], n = params[it.y].length / (it.shape === null ? 1 : sizes[it.shape]);
      if (tt.length !== n) throw new Error(`Time variable '${it.tt}' and interpolation target '${it.y}' must have the same length, but do not (${tt.length} vs ${n})`);
      for (let i = 1; i < tt.length; i++) if (tt[i - 1] >= tt[i]) throw new Error(`Time variable '${it.tt}' must be strictly increasing but was not at index ${i}`);
    }
    // ---- state packing
    const layout = {};
    let nState = 0;
    for (const v of meta.packing) {
      const length = v.shape === null ? 1 : sizes[v.shape];
      if (v.shape !== null && shapes[v.shape].some((d) => !(d >= 1))) throw new Error(`All dimension values must be at least 1, but this is not the case for ${v.name}`);
      layout[v.name] = { start: nState, length };
      nState += length;
    }
    // ---- memory layout (8-byte aligned)
    const ex = mod._pool.pop() ?? new WebAssembly.Instance(mod.module, { env: mod.env }).exports;
    const base = (ex.heap_base() + 7) & ~7;
    let top = base;
    const alloc = (bytes) => { const p = top; top += (bytes + 7) & ~7; return p; };
    const itblPtr = alloc(4 * meta.itbl.length), ftblPtr = alloc(8 * meta.ftbl.length), rngPtr = alloc(32);
    const ptrs = {};
    const internalShape = new Map(meta.internals);
    const itbl = meta.itbl.map((key) => {
      const [kind, a, b] = key.split(":");
      if (kind === "int") return ints[a];
      if (kind === "mult") return a.split("*").reduce((m, d) => m * (/^\d+$/.test(d) ? +d : ints[d]), 1);
      if (kind === "off") return layout[a].start;
      if (kind === "ptr") return (ptrs[key] = alloc(8 * sizes[a === "param" ? arrays[b].shape : internalShape.get(b)]));
      throw new Error(`unknown table entry ${key}`);
    });
    const stateA = alloc(8 * nState), stateB = alloc(8 * nState);
    const mem = ex.memory;
    const need = top - mem.buffer.byteLength;
    if (need > 0) mem.grow(Math.ceil(need / 65536));
    const buf = mem.buffer; // not grown again: the views below stay valid
    new Uint8Array(buf, base, top - base).fill(0); // a recycled instance starts from zero, like a new one
    new Int32Array(buf, itblPtr, itbl.length).set(itbl);
    new Float64Array(buf, ftblPtr, meta.ftbl.length).set(meta.ftbl.map((name) => reals[name]));
    for (const [key, ptr] of Object.entries(ptrs)) {
      const [, kind, name] = key.split(":");
      if (kind !== "param") continue; // internal arrays start at zero, as buildInternal() makes them
      const dst = new Float64Array(buf, ptr, sizes[arrays[name].shape]), src = params[name];
      if (arrays[name].int) for (let i = 0; i < dst.length; i++) dst[i] = Math.round(src[i]); // readIntArray
      else dst.set(src);
    }
    // ---- random numbers
    const deterministic = rng === "deterministic";
    let bytes = null;
    if (!deterministic) {
      if (rng instanceof Uint8Array && rng.length === 32) bytes = rng;
      else if (rng && typeof rng.seed === "number") bytes = seedBytes(rng.seed);
      else throw new Error('rng must be a Uint8Array(32), { seed: number } or "deterministic"');
      new Uint8Array(buf, rngPtr, 32).set(bytes);
      ex.rng_set(rngPtr);
    }
    ex.set_deterministic(deterministic ? 1 : 0);
    ex.setup(itblPtr, ftblPtr, stateA, stateB, nState, time, dt); // also sets the initial state

    this.layout = layout;
    this.length = nState;
    this._mod = mod;
    this._ex = ex;
    this._buf = buf;
    this._rngPtr = rngPtr;
    this._a = stateA;
    this._viewA = new Float64Array(buf, stateA, nState);
    this._viewB = new Float64Array(buf, stateB, nState);
  }

  // Advance n time steps. reff: true (default) computes Reff every step, false never (it keeps its last computed
  // value), "last" only on the last of the n steps. Nothing else in the state depends on the choice.
  step(n = 1, { reff = true } = {}) {
    this._ex.run(n, reff === "last" ? 2 : reff ? 1 : 0);
    return this;
  }

  get time() { return this._ex.get_time(); }

  // The current state, as a view into the WebAssembly memory: valid until the next step() (copy it to keep it).
  get state() { return this._ex.state_ptr() === this._a ? this._viewA : this._viewB; }

  // Sum over all elements of a state variable (added in packing order)
  total(name) {
    const { start, length } = this.layout[name], s = this.state;
    let t = 0;
    for (let i = start; i < start + length; i++) t += s[i];
    return t;
  }

  // The generator's current state: 32 bytes, in the layout of dust2::dust_system_rng_state()
  rngState() {
    this._ex.rng_get(this._rngPtr);
    return new Uint8Array(this._buf, this._rngPtr, 32).slice();
  }

  // The next uniform draw on (0, 1] from the sim's own stream (as MontyRandom.random() in src/rng.js)
  random() { return this._ex.random_real(); }

  // Hand the WebAssembly instance back to the module for the next create(). The sim (and any state view taken
  // from it) must not be used afterwards.
  dispose() {
    if (!this._ex) return;
    this._mod._pool.push(this._ex);
    this._ex = this._viewA = this._viewB = this._buf = null;
  }
}

async function compile(source) {
  let module = source;
  if (!(source instanceof WebAssembly.Module)) {
    const bytes = typeof source?.arrayBuffer === "function" ? await source.arrayBuffer() : source;
    module = await WebAssembly.compile(bytes);
  }
  return new FastSimModule(module);
}

export const FastSim = { compile, seedBytes };
export default FastSim;
