# Notes for Skadi / odin2-js / dust2-js / skadi-chart from this build

This site uses Skadi's build to compile PREVAIL (a 915-line, age x vaccination-stratum x risk, stochastic odin2 model)
to JavaScript and to validate a Skadi store of 39 country x disease form assets, then runs the model in a pool of Web
Workers (as WebAssembly made from that JavaScript, with the JavaScript itself as the fallback). Things that came up,
roughly in order of how much they mattered. Items 10 and 11 repeat what the cholera explorer found
(mrc-ide/cholera-aa-explorer-odin, NOTES_FOR_SKADI.md).

1. **No docker? A local odin.api works.** odin.api's `POST /compile2` is `odin2::odin_validate()` +
   `odin2::odin_show_js()` with `check_bounds = FALSE`, from `mrc-ide/odin2@52a037f` (branch `odin2-js-wip`, what
   `mrcide/odin.api:3c975e4` installs; the r-universe odin2 0.3.46 has no JS backend). `scripts/odin_api_local.mjs`
   answers `/compile2` with exactly that (via `scripts/compile_js.R`), so Skadi's real builder runs on a laptop without
   docker. CI uses docker as skadi-action does; both give the same JavaScript and the same draw-for-draw validation.
   A documented "run odin.api natively" path in Skadi would help.
2. **PREVAIL needed no model patch.** Only `Binomial()` draws and `interpolate(..., "constant")` (arrays of rank 1-3
   from rank 2-4 inputs) are used. The serosurvey `data()` / `~ Poisson()` block is silently dropped by the JS backend:
   fine here, but a warning would be kinder. With default bounds checking odin2 emits ~250 "Cannot validate array
   access" warnings then fails (E3003); `check_bounds = FALSE` (as odin.api passes) is required.
3. **WebAssembly from the generated JavaScript: about four times faster, bit-identical.** The generated code is a
   long list of small loops over arrays, which is exactly what WebAssembly is good at. `scripts/wasm_build.mjs`
   parses odin2's JavaScript (acorn), transpiles `initial()` and `update()` statement by statement to AssemblyScript
   and compiles it (3 s, npm tools only); `src/wasm/support.ts` has xoshiro256+ and monty's binomial on native
   `u64`. Every state element matches the JavaScript model on every day, and so matches R draw for draw
   (`tests/validate_wasm.mjs`). 0.19 ms a step becomes 0.04 to 0.05, and a live scenario in the explorer went from
   5 s to 0.2 s. This would be worth having in odin2 or Skadi proper (a `wasm` target, or this route).
4. **Speed of the generated `update()`.** As emitted, a 3-year run takes ~1.16 s in V8 (C++: ~75 ms), mostly repeated
   `params.dim.X.mult[k]`, `params.X` and `internal.X` look-ups inside every array loop. Hoisting them into locals at
   the top of `update()` (`scripts/optimise_model.mjs`, a mechanical rewrite of the generated code) gives ~225 ms with
   bit-identical results. That transform belongs in odin2's JS generator. After it, ~55% of the time is `update()` and
   ~25% binomial draws. Two smaller ones are in the same script: reading the state as zero-copy views instead of
   `packing.unpackArray(state)` every step, and making the next-generation-matrix block skippable. Calling the
   generated `update()` directly on two swapped `Float64Array`s (`src/sim.js`) instead of through `System` is worth
   another ~10%. One warning: switching a block of the generated function on for the first time late in a long run
   (V8 de-optimising a 140 KB function) segfaulted node 24 twice; a flag fixed for the life of the run is fine.
5. **dust2-js's `binomial(n, p)` doesn't round `n`.** monty rounds `n` (`std::round`) before drawing. PREVAIL's
   compartments are non-integer (deterministic ageing), so dust2-js draws from Binomial(non-integer n, p) and is biased
   (median totals ~1% low in the "routine immunisation stopped" scenario, 5-7 standard errors). The built-in `Random`
   also can't be seeded and shares one stream across particles. `src/rng.js` ports monty's xoshiro256+ and binomial
   line by line; seeded with a particle's state from `dust2::dust_system_rng_state()` it reproduces R draw for draw.
   Worth having in dust2-js (`Random` from a seed and per-particle streams, monty-compatible binomial).
6. **Integer-typed array parameters.** dust2 (C++) casts `S0`, `I0`, `Rpop0` with truncation; dust2-js `readIntArray`
   uses `Math.round`. We truncate before passing them.
7. **Precision of JSON parameters.** `jsonlite::write_json(digits = NA)` gives 15 significant digits; runs then drift
   from R after a few weeks. `digits = I(17)` gives exact parity.
8. **Ensembles, scenarios and summaries live outside Skadi** (as in the cholera site): the form assets hold the 39
   country x disease parameter sets; R0, starting immunity (S0/Rpop0 for 7 R0 values), the scenario (coverage by year,
   introductions, a reactive campaign) and the summaries across runs are built by the page (`src/engine.js`). R0 is
   not a form field, because it only changes the initial state and one scalar: as a form field it would have made
   273 form assets of ~30 KB, almost all duplicated. A store type with "base parameters + per-option overrides" would
   cover this.
9. **Many runs need workers.** Each run is independent, so the pool queues small chunks of runs to
   `navigator.hardwareConcurrency - 1` workers (`src/pool.js`), cancels superseded requests between chunks and streams
   partial results so charts fill in. Generic enough to live in Skadi or dust2-js.
10. **Builder small bits (still there at `21358ec`).** `formAssetsPath` points at `forms.json` instead of the
   `formAssets` folder, and stores run in an un-awaited `forEach(async ...)`, so errors surface as unhandled rejections;
   `scripts/skadi_build.sh` waits for and checks the outputs.
11. **skadi-action can't do builder-only, and has no pinned ref.** As before: we repeat its steps up to the builder in
    `.github/workflows/pages.yml` and deploy with `actions/deploy-pages`. Inputs like `build-app: false` and
    `skadi-ref:` would let us use it directly.
12. **skadi-chart 1.1.17.** (a) The tooltip element's class is `skadi-charts-tooltip` (the cholera site styled
    `.skadi-chart-tooltip`, so its tooltips were transparent and under the sticky panel); styled correctly here,
    tooltips work. (b) `makeResponsive()` adds a ResizeObserver and a window listener on every redraw and never removes
    them; we keep one observer per container instead. (c) `animationDuration: 0` is ignored (falsy); we pass 1 for
    reduced motion. (d) No bars, stacked areas, bands, spans, reference lines, legends or date axes: bands/lines are a
    custom layer, bars are plain SVG (`drawBars` in `src/charts.js`). (e) Still no licence file in the npm package.
