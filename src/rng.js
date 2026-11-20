// Runs PREVAIL's odin2 model (compiled to JS by odin2::odin_show_js, see ../compile_js.R) with dust2-js.
// Works in node and in a Web Worker (no node-only imports here).
//
//  - loadGenerator(modelJson): eval the odin.api-style {model: "<js>...odin_system;"} into a generator
//  - prepareParams(p): the dust2 C++ / JS differences in reading parameters, smoothed over
//  - MontyRandom: xoshiro256+ and monty's binomial, draw-for-draw identical to dust2/monty in R
//      (give it the 32 bytes of a particle's RNG state from dust2::dust_system_rng_state() to reproduce R exactly)
//  - DeterministicRandom: every draw replaced by its expectation (dust2's deterministic = TRUE)
//  - simulate(): run particles, return chosen state totals per particle and time
import { System } from "@reside-ic/dust2";

export function loadGenerator(modelJson) {
  if (modelJson.metadata && modelJson.metadata.time !== "discrete") throw new Error("expected a discrete-time model");
  return (0, eval)(modelJson.model ?? modelJson.generator);
}

// dust2 (C++) reads integer-typed array parameters (S0, I0, Rpop0 here) by casting double -> int, i.e. truncation;
// dust2-js's readIntArray uses Math.round. Truncate here so both see the same initial state.
const INT_ARRAYS = ["S0", "I0", "Rpop0"];
export function prepareParams(p) {
  const q = { ...p };
  for (const k of INT_ARRAYS) if (q[k]) q[k] = q[k].map(Math.trunc);
  return q;
}

// ---------------------------------------------------------------------------------------------------------
// xoshiro256+ on 32-bit halves (no BigInt): state = Uint32Array(8) as [lo0, hi0, lo1, hi1, lo2, hi2, lo3, hi3]
export class Xoshiro256Plus {
  constructor(state) {
    this.s = new Uint32Array(8);
    if (state) this.s.set(state);
  }
  static fromBytes(bytes, offset = 0) { // 32 little-endian bytes (one particle of dust_system_rng_state())
    const s = new Uint32Array(8);
    for (let w = 0; w < 8; w++) {
      const b = offset + 4 * w;
      s[w] = (bytes[b] | (bytes[b + 1] << 8) | (bytes[b + 2] << 16) | (bytes[b + 3] << 24)) >>> 0;
    }
    return new Xoshiro256Plus(s);
  }
  static fromSeed(seed) { // splitmix64-ish seeding for browser use (not R-compatible)
    let x = BigInt.asUintN(64, BigInt(seed));
    const s = new Uint32Array(8);
    for (let i = 0; i < 4; i++) {
      x = BigInt.asUintN(64, x + 0x9e3779b97f4a7c15n);
      let z = x;
      z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
      z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
      z = z ^ (z >> 31n);
      s[2 * i] = Number(z & 0xffffffffn);
      s[2 * i + 1] = Number(z >> 32n);
    }
    return new Xoshiro256Plus(s);
  }
  // monty::random::random_real<double>: (next() >> 11) * 2^-53 + 2^-54, on (0, 1]
  random() {
    const s = this.s;
    // result = s0 + s3 (64-bit)
    const lo = (s[0] + s[6]) >>> 0;
    const carry = lo < s[0] ? 1 : 0;
    const hi = (s[1] + s[7] + carry) >>> 0;
    // t = s1 << 17
    const tlo = (s[2] << 17) >>> 0;
    const thi = ((s[3] << 17) | (s[2] >>> 15)) >>> 0;
    // s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3; s2 ^= t; s3 = rotl(s3, 45)
    s[4] ^= s[0]; s[5] ^= s[1];
    s[6] ^= s[2]; s[7] ^= s[3];
    s[2] ^= s[4]; s[3] ^= s[5];
    s[0] ^= s[6]; s[1] ^= s[7];
    s[4] ^= tlo; s[5] ^= thi;
    // rotl 45 = rotl 32 then rotl 13: swap halves, then rotate by 13
    const a = s[7], b = s[6]; // after swap: lo = old hi, hi = old lo
    s[6] = ((a << 13) | (b >>> 19)) >>> 0;
    s[7] = ((b << 13) | (a >>> 19)) >>> 0;
    // (x >> 11) as a double: hi * 2^21 + (lo >>> 11)
    return (hi * 2097152 + (lo >>> 11)) * 1.1102230246251565e-16 + 1.1102230246251565e-16 / 2;
  }
}

// monty's binomial (inst/include/monty/random/binomial.hpp), ported line by line
const K_TAIL = [0.08106146679532733, 0.041340695955409457, 0.02767792568499805, 0.020790672103764951,
  0.016644691189821703, 0.013876128823071987, 0.011896709945892425, 0.010411265261971892,
  0.0092554621827094508, 0.0083305634333594725];
function stirlingTail(k) {
  if (k <= 9) return K_TAIL[Math.trunc(k)];
  const kp1sq = (k + 1) * (k + 1);
  return (1 / 12 - (1 / 360 - 1 / 1260 / kp1sq) / kp1sq) / (k + 1);
}
function fastPow(x, n) { // n integer >= 0
  let pow = 1.0;
  if (n !== 0) {
    while (true) {
      if (n & 1) pow *= x;
      n = Math.floor(n / 2);
      if (n) x *= x; else break;
    }
  }
  return pow;
}
function inversionCalc(u, n, p) {
  const q = 1 - p, r = p / q, g = r * (n + 1);
  let f = fastPow(q, n);
  let k = 0;
  const maxK = Math.min(n, 63);
  while (u >= f) {
    u -= f;
    k++;
    f *= (g / k - r);
    if (k > maxK) return -1;
  }
  return k;
}
function btrs(rng, n, p) {
  const stddev = Math.sqrt(n * p * (1 - p));
  const b = 1.15 + 2.53 * stddev;
  const a = -0.0873 + 0.0248 * b + 0.01 * p;
  const c = n * p + 0.5;
  const v_r = 0.92 - 4.2 / b;
  const r = p / (1 - p);
  const alpha = (2.83 + 5.1 / b) * stddev;
  const m = Math.floor((n + 1) * p);
  while (true) {
    let u = rng.random();
    let v = rng.random();
    u -= 0.5;
    const us = 0.5 - Math.abs(u);
    const k = Math.floor((2 * a / us + b) * u + c);
    if (us >= 0.07 && v <= v_r) return k;
    if (k < 0 || k > n) continue;
    v = Math.log(v * alpha / (a / (us * us) + b));
    const upper = (m + 0.5) * Math.log((m + 1) / (r * (n - m + 1))) +
      (n + 1) * Math.log((n - m + 1) / (n - k + 1)) +
      (k + 0.5) * Math.log(r * (n - k + 1) / (k + 1)) +
      stirlingTail(m) + stirlingTail(n - m) - stirlingTail(k) - stirlingTail(n - k);
    if (v <= upper) return k;
  }
}
export function montyBinomial(rng, n, p) {
  if (n < 0 || p < 0 || p > 1 || (Number.isNaN(p) && n > 0) || (Number.isNaN(n) && p > 0)) {
    throw new Error(`Invalid call to binomial with n = ${n}, p = ${p}`);
  }
  if (n === 0 || p === 0) return 0;
  if (p === 1) return n;
  const q = p > 0.5 ? 1 - p : p;
  let draw;
  if (n * q >= 10) {
    draw = btrs(rng, n, q);
  } else {
    const ni = Math.trunc(n); // static_cast<int>(n)
    do { draw = inversionCalc(rng.random(), ni, q); } while (draw < 0);
  }
  return p > 0.5 ? n - draw : draw;
}

// The object dust2-js passes to the generated update() as `random` (only binomial is used by PREVAIL).
export class MontyRandom {
  constructor(rng) { this.rng = rng; }
  random() { return this.rng.random(); }
  // monty::random::binomial() rounds n (std::round) before drawing, so draws are whole numbers even when
  // n is not (PREVAIL's aging flows make most compartments non-integer).
  binomial(n, p) { return montyBinomial(this.rng, Math.round(n), p); }
  poisson() { throw new Error("poisson not implemented (unused by PREVAIL)"); }
  normal() { throw new Error("normal not implemented (unused by PREVAIL)"); }
  uniform(min, max) { return min + (max - min) * this.rng.random(); }
}

// dust2's deterministic mode: every draw replaced by its expectation (as dust2/monty do in R)
export class DeterministicRandom {
  binomial(n, p) { return n > 0 && p > 0 ? n * p : 0; }
  poisson(lambda) { return lambda; }
  normal(mean) { return mean; }
  uniform(min, max) { return (min + max) / 2; }
  exponential(rate) { return 1 / rate; }
}

// ---------------------------------------------------------------------------------------------------------
// Run nParticles independent particles (each with its own Random, like dust2's per-particle streams) and
// return, for each requested state, the total over all its elements: out[name][particle][timeIndex].
// `randoms`: array of Random objects (one per particle). dt = 1 day.
export function simulate(generator, params, times, randoms, totals = ["new_case"]) {
  const out = Object.fromEntries(totals.map((k) => [k, []]));
  for (let p = 0; p < randoms.length; p++) {
    const sys = System.createDiscrete(generator, params, times[0], 1, 1, undefined, randoms[p]);
    sys.setStateInitial();
    const idx = sys._statePacker._idx;
    // dust2-js wants the selected state indices in increasing order
    const order = totals.map((k, j) => [idx[k].start, j]).sort((a, b) => a[0] - b[0]);
    const sel = [];
    const ranges = new Array(totals.length);
    for (const [start, j] of order) {
      const { length } = idx[totals[j]];
      ranges[j] = [sel.length, length];
      for (let i = 0; i < length; i++) sel.push(start + i);
    }
    const res = sys.simulate(times, sel).resultValues(); // ndarray [particle, element, time]
    totals.forEach((k, j) => {
      const [from, length] = ranges[j];
      const v = new Float64Array(times.length);
      for (let t = 0; t < times.length; t++) {
        let s = 0;
        for (let i = 0; i < length; i++) s += res.get(0, from + i, t);
        v[t] = s;
      }
      out[k].push(v);
    });
  }
  return out;
}

// R's quantile(type = 7)
export function quantile(sorted, q) {
  const n = sorted.length;
  const h = (n - 1) * q, lo = Math.floor(h), hi = Math.ceil(h);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}
