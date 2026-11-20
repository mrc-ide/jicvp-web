# The model in WebAssembly

An experimental fast path: the odin2-generated JavaScript model, transpiled mechanically to WebAssembly. It gives
the same numbers as the JavaScript model under dust2-js (every element of the state, bit for bit, on every day) and
therefore the same daily infections as PREVAIL in R, about four times faster.

```
node scripts/wasm_build.mjs build/model.opt.json build/model.wasm   # ~3 s; needs only `npm ci` (assemblyscript, acorn)
node tests/validate_wasm.mjs                                        # ~30 s; exactness and timings
```

```js
import { FastSim } from "./fastsim.js";
const mod = await FastSim.compile(wasmBytes);            // once per worker
const sim = mod.create(params, { rng });                 // rng: Uint8Array(32) | { seed } | "deterministic"
sim.step(7, { reff: "last" });                           // 7 days inside WebAssembly; Reff computed on the last
sim.state; sim.layout; sim.time; sim.total("new_case");  // state: Float64Array view, dust2 packing order
sim.dispose();                                           // optional: recycle the instance for the next create()
```

## How it works

`scripts/wasm_build.mjs` parses the generator's JavaScript (acorn) and writes AssemblyScript to `build/wasm/model.ts`:

- `buildParams()` and `buildInternal()` are read, not run: they give the scalar and array parameters (with
  defaults), every array's dimensions in terms of the integer parameters, the interpolators and the state packing.
  This layout is stored as JSON in a custom section of the `.wasm` (`odin_fastsim`, 12 kB). `src/fastsim.js` reads it,
  checks and copies a parameter object into the instance's linear memory, and fills two small tables (i32:
  dimensions, their products, state offsets, array pointers; f64: real parameters) that the generated code loads
  into locals on entry. Nothing is specialised to 5 or 7 vaccination strata: one `.wasm` serves both.
- `initial()` and `update()` are translated statement by statement, keeping the loops and the order of every
  floating-point operation. Array accesses become unchecked `f64` loads and stores; loop counters, dimensions and
  index arithmetic are `i32`; everything else is `f64`. `Math.max`/`Math.min` map to wasm's `f64.max`/`f64.min` (same
  NaN and signed-zero rules as JavaScript).
- The equations that only feed `Reff` (the next-generation matrix) are made skippable: found by dependency analysis,
  or, when the input is the hoisted build, through the `internal.__skipReff` guards it already carries. A skipped
  step leaves `Reff` at its last computed value and changes nothing else, including the random number stream.

`src/wasm/support.ts` is the only hand-written AssemblyScript: xoshiro256+ and monty's binomial ported line by line
from `src/rng.js` on native `u64`, dust2-js's array sums and constant interpolation, and the load/store helpers.
`Math.log` (used by the binomial's BTRS acceptance test) is imported from the host, so it is the very function the
JavaScript path calls. One deliberate difference from the port in `src/rng.js`: `fastPow` multiplies by exactly 1.0
where the original skips a multiplication, which removes an unpredictable branch (a quarter of the run time) without
changing a bit of the result.

The script accepts the Skadi build (`build/stores/prevail/model.json`) and the hoisted build
(`build/model.opt.json`, before or after the `__skipReff` change); all three validate. Anything it does not
understand stops the build with the offending source location, rather than being guessed at.

## What is checked (`tests/validate_wasm.mjs`)

The 16 cases of `tests/validate.mjs` (4 settings x 2 scenarios x R's or the site's parameters):

- against R: 70,144 daily infection counts identical for the 4 particles started from R's generator state; total S
  within 1e-6; deterministic mode within 1e-9 (observed 4e-15)
- against the JavaScript model under dust2-js: the whole state identical on all 1,096 days, stochastic and
  deterministic
- with the Reff block skipped (`reff: false`, `reff: "last"`): all other state variables and the generator state
  identical, Reff right again after a step that computes it
- `{ seed }` gives the stream of `Xoshiro256Plus.fromSeed(seed)`

The same exactness holds in Chrome 158 in a classic Web Worker with an esbuild iife bundle (checked by hand).

## Timings

PSE measles, 3-year run (1,095 daily steps, state length 616), one thread, warm, node 24. The machine was shared
while measuring; ranges are over repeated runs of the script.

| | ms per step | relative |
|---|---|---|
| JavaScript, dust2-js (the current path) | 0.18 - 0.21 | 1 |
| WebAssembly | 0.040 - 0.049 | 4.1 - 4.6x |
| WebAssembly, Reff skipped | 0.037 - 0.047 | 4.4 - 5.0x |
| WebAssembly, deterministic | 0.025 - 0.032 | 6.6 - 7.5x |

For reference, dust2 (C++) in R is about 0.07 ms per step. `create()` costs 0.1 - 0.2 ms per sim. Stepping day by
day or in longer stretches costs the same. In headless Chrome the WebAssembly figures were 0.045 and 0.041 ms per
step and the first (cold) 3-year run took 50 ms. `build/model.wasm` is 52 kB (10 kB gzipped).

About 40% of what is left is the binomial sampler (compare the deterministic row), whose arithmetic is fixed by the
requirement to reproduce monty draw for draw.

## Limitations

- Not wired into `src/engine.js` or the workers yet, and `scripts/build.mjs` does not ship `model.wasm`.
- Supports what this model uses of odin2's JavaScript output, and a little more: discrete time, `random.binomial`
  only, constant interpolation, `sumAll`/`sum1..4`, `Math.max/min/floor/ceil/trunc/sqrt/abs` natively and `exp`,
  `log`, `pow` etc. through host imports (that last route is untested: PREVAIL uses none). No other distributions, no linear or spline interpolation, no
  `zero_every`, no delays, no `compareData`.
- Integers (loop counters, dimensions, integer parameters and arithmetic among them) are `i32`.
- A `.wasm` must be rebuilt whenever the model's JavaScript changes; nothing ties the two together at run time
  except `tests/validate_wasm.mjs`, which compares them state for state.
- `sim.state` is a view into WebAssembly memory: read it before the next `step()`, copy it to keep it.
- Each live sim is a WebAssembly instance. They are cheap, but call `dispose()` in loops over many particles.
