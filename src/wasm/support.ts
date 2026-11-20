// Hand-written AssemblyScript support code for the WebAssembly build of an odin2 discrete-time model
// (scripts/wasm_build.mjs copies this file next to the generated build/wasm/model.ts and compiles both with asc).
//
//  - xoshiro256+ and monty's binomial: a line-by-line port of src/rng.js (itself a port of monty's C++), on native
//    u64. Math.log is imported from the host so the BTRS acceptance test uses the very same function as the JS path.
//  - the array sums and the constant interpolation of dust2-js (same order of additions, same search)
//  - rd/wr: unchecked f64 loads and stores on raw linear memory (the JS side, src/fastsim.js, lays the memory out)

// @ts-ignore: decorator
@external("env", "log")
declare function hostLog(x: f64): f64;
// @ts-ignore: decorator
@external("env", "binomial_error")
declare function binomialError(n: f64, p: f64): void;
// @ts-ignore: decorator
@external("env", "interpolate_error")
declare function interpolateError(t: f64, first: f64): void;

// @ts-ignore: decorator
@inline
export function rd(p: i32, i: i32): f64 {
  return load<f64>(<usize>(p + (i << 3)));
}
// @ts-ignore: decorator
@inline
export function wr(p: i32, i: i32, v: f64): void {
  store<f64>(<usize>(p + (i << 3)), v);
}

// ---------------------------------------------------------------------------------------------------------
// xoshiro256+ (monty::random::xoshiro256plus); state as four u64
let s0: u64 = 0, s1: u64 = 0, s2: u64 = 0, s3: u64 = 0;
let deterministic: bool = false;

export function rng_set(ptr: i32): void { // 32 little-endian bytes, as dust2::dust_system_rng_state()
  s0 = load<u64>(<usize>ptr);
  s1 = load<u64>(<usize>ptr, 8);
  s2 = load<u64>(<usize>ptr, 16);
  s3 = load<u64>(<usize>ptr, 24);
}
export function rng_get(ptr: i32): void {
  store<u64>(<usize>ptr, s0);
  store<u64>(<usize>ptr, s1, 8);
  store<u64>(<usize>ptr, s2, 16);
  store<u64>(<usize>ptr, s3, 24);
}
export function set_deterministic(on: i32): void { deterministic = on != 0; }

// monty::random::random_real<double>: (next() >> 11) * 2^-53 + 2^-54, on (0, 1]
// @ts-ignore: decorator
@inline
function randomReal(): f64 {
  const result = s0 + s3;
  const t = s1 << 17;
  s2 ^= s0;
  s3 ^= s1;
  s1 ^= s2;
  s0 ^= s3;
  s2 ^= t;
  s3 = rotl<u64>(s3, 45);
  return <f64>(result >> 11) * reinterpret<f64>(0x3CA0000000000000) + reinterpret<f64>(0x3C90000000000000);
}
export function random_real(): f64 { return randomReal(); }

// ---------------------------------------------------------------------------------------------------------
// monty's binomial (inst/include/monty/random/binomial.hpp), as ported in src/rng.js
const K_TAIL = memory.data<f64>([0.08106146679532733, 0.041340695955409457, 0.02767792568499805,
  0.020790672103764951, 0.016644691189821703, 0.013876128823071987, 0.011896709945892425, 0.010411265261971892,
  0.0092554621827094508, 0.0083305634333594725]);

function stirlingTail(k: f64): f64 {
  if (k <= 9.0) return load<f64>(K_TAIL + (<usize><i32>trunc<f64>(k) << 3));
  const kp1sq = (k + 1.0) * (k + 1.0);
  return (1.0 / 12.0 - (1.0 / 360.0 - 1.0 / 1260.0 / kp1sq) / kp1sq) / (k + 1.0);
}

// x^n by repeated squaring, n integer >= 0. The same multiplications in the same order as monty's fast_pow; where
// that skips `pow *= x` for a zero bit of n, this multiplies by exactly 1.0 instead (chosen without a branch: the
// bits of n are as good as random, and mispredicted branches made this the most expensive part of a draw).
function fastPow(x: f64, n: i64): f64 {
  let pow = 1.0;
  if (n != 0) {
    while (true) {
      const xb = reinterpret<u64>(x);
      pow *= reinterpret<f64>(0x3FF0000000000000 ^ ((xb ^ 0x3FF0000000000000) & (0 - (<u64>n & 1))));
      n >>= 1;
      if (n) x *= x; else break;
    }
  }
  return pow;
}

function inversionCalc(u: f64, n: f64, p: f64): f64 {
  const q = 1.0 - p, r = p / q, g = r * (n + 1.0);
  let f = fastPow(q, <i64>n);
  let k = 0.0;
  const maxK = min<f64>(n, 63.0);
  while (u >= f) {
    u -= f;
    k += 1.0;
    f *= (g / k - r);
    if (k > maxK) return -1.0;
  }
  return k;
}

function btrs(n: f64, p: f64): f64 {
  const stddev = sqrt<f64>(n * p * (1.0 - p));
  const b = 1.15 + 2.53 * stddev;
  const a = -0.0873 + 0.0248 * b + 0.01 * p;
  const c = n * p + 0.5;
  const v_r = 0.92 - 4.2 / b;
  const r = p / (1.0 - p);
  const alpha = (2.83 + 5.1 / b) * stddev;
  const m = floor<f64>((n + 1.0) * p);
  while (true) {
    let u = randomReal();
    let v = randomReal();
    u -= 0.5;
    const us = 0.5 - abs<f64>(u);
    const k = floor<f64>((2.0 * a / us + b) * u + c);
    if (us >= 0.07 && v <= v_r) return k;
    if (k < 0.0 || k > n) continue;
    v = hostLog(v * alpha / (a / (us * us) + b));
    const upper = (m + 0.5) * hostLog((m + 1.0) / (r * (n - m + 1.0))) +
      (n + 1.0) * hostLog((n - m + 1.0) / (n - k + 1.0)) +
      (k + 0.5) * hostLog(r * (n - k + 1.0) / (k + 1.0)) +
      stirlingTail(m) + stirlingTail(n - m) - stirlingTail(k) - stirlingTail(n - k);
    if (v <= upper) return k;
  }
  return 0.0;
}

// JavaScript's Math.round (ties towards +Infinity), as used by MontyRandom.binomial in src/rng.js
// @ts-ignore: decorator
@inline
function jsRound(x: f64): f64 {
  const up = ceil<f64>(x);
  return select<f64>(up, up - 1.0, up - 0.5 <= x);
}

// random.binomial(n, p) of the generated update(): MontyRandom (stochastic) or DeterministicRandom
export function binomial(size: f64, p: f64): f64 {
  if (deterministic) return size > 0.0 && p > 0.0 ? size * p : 0.0;
  const n = jsRound(size);
  if (n < 0.0 || p < 0.0 || p > 1.0 || (isNaN<f64>(p) && n > 0.0) || (isNaN<f64>(n) && p > 0.0)) {
    binomialError(n, p);
    return NaN;
  }
  if (n == 0.0 || p == 0.0) return 0.0;
  if (p == 1.0) return n;
  const q = p > 0.5 ? 1.0 - p : p;
  let draw: f64;
  if (n * q >= 10.0) {
    draw = btrs(n, q);
  } else {
    do { draw = inversionCalc(randomReal(), n, q); } while (draw < 0.0);
  }
  return p > 0.5 ? n - draw : draw;
}

// ---------------------------------------------------------------------------------------------------------
// dust2-js imports.array.sum*: accumulate from 0 in column-major order (first index fastest)
export function sumAll(p: i32, n: i32): f64 {
  let t = 0.0;
  for (let i = 0; i < n; i++) t += rd(p, i);
  return t;
}
export function sum1(p: i32, i0: i32, i1: i32): f64 {
  let t = 0.0;
  for (let i = i0; i <= i1; i++) t += rd(p, i);
  return t;
}
export function sum2(p: i32, m1: i32, i0: i32, i1: i32, j0: i32, j1: i32): f64 {
  let t = 0.0;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) t += rd(p, i + j * m1);
  return t;
}
export function sum3(p: i32, m1: i32, m2: i32, i0: i32, i1: i32, j0: i32, j1: i32, k0: i32, k1: i32): f64 {
  let t = 0.0;
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) t += rd(p, i + j * m1 + k * m2);
  return t;
}
export function sum4(p: i32, m1: i32, m2: i32, m3: i32, i0: i32, i1: i32, j0: i32, j1: i32, k0: i32, k1: i32,
  l0: i32, l1: i32): f64 {
  let t = 0.0;
  for (let l = l0; l <= l1; l++)
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) t += rd(p, i + j * m1 + k * m2 + l * m3);
  return t;
}

// dust2-js constant interpolation: index of the last time <= t (the last one if t is beyond the end)
export function interpIndex(t: f64, tt: i32, n: i32): i32 {
  if (t < rd(tt, 0)) {
    interpolateError(t, rd(tt, 0));
    return 0;
  }
  let i = 0;
  while (i < n && !(t <= rd(tt, i))) i++;
  if (i == n) return n - 1;
  return rd(tt, i) != t ? i - 1 : i;
}
// InterpolateConstantArray.eval(t): copy slice `index` of y (each `size` long) into dst
export function interpArray(t: f64, tt: i32, n: i32, y: i32, dst: i32, size: i32): void {
  const idx = interpIndex(t, tt, n);
  memory.copy(<usize>dst, <usize>(y + ((idx * size) << 3)), <usize>(size << 3));
}
