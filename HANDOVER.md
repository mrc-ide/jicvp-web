# Handover

## Goal

A new version of JICVP (the Jameel Institute Crisis Vaccination Planner, previously a Shiny app at
`jameel-institute/jicvp`) as a fast static site built with Skadi: PREVAIL's odin2 model compiled to JavaScript by
Skadi's build and run live in the browser, plus precomputed JSON for what doesn't need to be live. A scrollytelling
story, a scenario explorer, country briefs and a methods page, looking like DAEDALUS. Private repo
`mrc-ide/jicvp-web`, public Pages site https://mrc-ide.github.io/jicvp-web/.

## Where it stands (v2.2, 22 Dec 2026)

v2.0 reproduced the Shiny app's results faithfully, and they were not believable: large outbreaks within weeks in
every setting whatever happened to vaccination. v2.1 fixed that by rebuilding the inputs here. v2.2 replaces that
with the upstream fit.

* **Starting immunity is fitted to serosurveys.** PREVAIL's calibration, run in R, writes each country x disease as
  137 to 196 posterior draws ("worlds"): `site/inputs/<ISO>_<disease>.json` (version 2) and the matching form asset.
  A world carries its own R0, its own fitted parameters in `params` (the two weights that set how much protection
  infants get from their mothers' antibodies), its own state at the start of 2026 and a weight. `worldBase()` in
  `src/engine.js` lays `params` over the form asset for every run, and expands the two waning rates from one value
  per vaccination stratum to one per age group and stratum, as PREVAIL's `waning_by_age()` does; the model has
  needed the wider shape since PREVAIL `158a05f`, and without this the site cannot run at all.
  `tests/check_worlds.mjs` checks the tool's R today against the `reff` PREVAIL stored, world by world. Settings
  with no survey of their own for a disease borrow from those that have one (flag from serofit's
  `predicted_immunity.csv`).
* **The site's own reconstruction is retired.** `scripts/history.mjs`, `scripts/reconstruct.mjs` and
  `site/reconstruction.json` no longer set any starting point; they survive only as the source of two diagnostics
  (infections against reported cases by year, implied share of infections reported), carried into `site/worlds.json`
  by `scripts/worlds_summary.mjs`. Every page reads `site/worlds.json`.
* **All 39 settings are on the fitted inputs** (6,149 worlds in all), so nothing is skipped any more. The first
  world of each file carries no `params` of its own and falls back to the form asset's weights; it still matches
  its stored `reff`.
* **The problems in PREVAIL 0.1.0's shipped inputs** that v2.1 worked round are still listed, with code pointers, in
  [NOTES_FOR_PREVAIL.md](NOTES_FOR_PREVAIL.md) and docs/prevail-review.html.
* **One benchmark.** UK measles: R = 0.87 (0.80 to 1.01), 6.4% susceptible, against UKHSA's 2023 risk assessment for
  England (R 0.48 to 0.83 outside London, 0.92 to 1.6 in London, 0.45 to 0.90 across England; 2.5 to 3.6% susceptible outside London, 4 to 6.4% in London):
  overlapping, ours a little higher in the middle and with more susceptible adults. The shipped inputs had 8.0
  and 34%.
* **Uncertainty built in.** Each run draws one world by weight; scenarios are paired. R0 and coverage accuracy are
  no longer controls or groupings anywhere: the explorer has one "Starting immunity" control (best estimate / more
  immune / less immune, the weighted thirds of worlds by R today, `imm=` in the URL), and the briefs and the story
  group runs by thirds of R0 and of R today. The pages lead with the chance of a large outbreak and when, with
  ranges, single runs, and a table of what drives the range.
* **Sub-national use.** The explorer takes a population size (a region, district or camp) and a local immunity gap,
  and "Print brief" turns any scenario into a report.
* **Speed.** The Skadi-built JavaScript is transpiled mechanically to WebAssembly (`scripts/wasm_build.mjs`,
  bit-identical, about four times faster). A live scenario (32 three-year runs) takes about 0.2 s on a laptop, from
  5 s before; the national defaults appear at once from precomputed results.
* **Look.** DAEDALUS's own SCSS compiled with CoreUI is the stylesheet's first layer; rail, header, globe, form
  panel, cards and controls are its components (`src/css/README.md`).
* **The site runs the same version of the model as the fits** (PREVAIL 0.6.7, commit `33cb537`), so R today on the
  site is the model's own number for the fitted state, maternal protection included.
* **Checked:** both validations pass (JavaScript 32/32, WebAssembly 16/16: every daily infection count identical to
  PREVAIL 0.6.7 in R on the reference runs, from the site's own parameters); `check_worlds.mjs` matches all 6,149
  stored `reff` values; headless page check at desktop and phone widths.

## What the corrected picture says (measles)

R today, middle of the worlds (range), from the fits: it sits a little below 1 almost everywhere, which is what
measles that is circulating but not growing looks like. Papua New Guinea 1.02 (0.74 to 1.18), Myanmar 0.94
(0.68 to 1.21), Haiti 0.93 (0.74 to 1.16), Venezuela 0.89 (0.50 to 1.16), UK 0.87 (0.80 to 1.01), Somalia 0.81
(0.59 to 0.99), DRC 0.80 (0.64 to 1.01), Chad 0.78 (0.55 to 1.00), Burkina Faso 0.70 (0.38 to 0.94), Sudan 0.69
(0.49 to 0.98), Guatemala 0.63 (0.36 to 0.89), Afghanistan 0.59 (0.37 to 0.82), Palestine 0.55 (0.39 to 0.93). The
top of each range crosses 1 in most settings, so a growing outbreak is within the fit's uncertainty. If routine immunisation stops in Palestine: almost
nothing in year 1, then an outbreak of 1,000 cases or more in half of runs by the end of year 3 and 99% by year 5
(typically starting after 2.9 years, 1.1 to 4.8). Kept as it is, no run reaches 1,000 cases in five years and 1 in
10 reaches 100.

## Open questions, most important first

1. **Resolved:** the four settings that were still on the old reconstruction's worlds (GBR_pertussis, GTM_pertussis,
   HTI_diphtheria, VEN_diphtheria) now ship PREVAIL-written worlds like the other 35.
2. **How far the borrowing holds.** Only GBR (all three), HTI (diphtheria, measles) and SDN (measles) have their own
   serosurvey; everything else borrows. The UK benchmark agrees on R, not on who is susceptible (more susceptible
   adults here than UKHSA). Haiti and PNG at high R still depend on thin SIA data; worth a sanity check against
   PAHO/WHO risk assessments.
3. **Diphtheria and pertussis are experimental** and labelled so. No boosters; infections include symptomless ones;
   diphtheria spreads in the model in the UK at R0 of 3 or 4. The diphtheria R0 range (2 to 4) follows PREVAIL's
   table rather than the Shiny app's default of 4; pertussis 12 to 15.
4. **National mixing.** Real outbreaks start in pockets. The custom population and the immunity gap are a first
   step, not a sub-national model (no local coverage data, no mixing between places).
5. **Fractions of people** (NOTES_FOR_PREVAIL 10): infection never quite goes extinct in PREVAIL, so in near-eliminated
   settings an outbreak does not need a new introduction once R passes 1. Small custom populations feel this most.
6. "Latest reported coverage" is WUENIC 2023, which for Sudan (51%) is already mid-crisis. The explorer's slider is
   relative to that; an absolute-coverage control might be clearer.
7. Phone timings are from headless Chrome with a slowed CPU; try real phones. The CSS bundle is 206 KB (37 KB
   gzipped) because it carries CoreUI.
8. Contributor affiliations and contact come from the Shiny app's methods.Rmd (its about.md differs). Imperial Sans
   is self-hosted as DAEDALUS does. skadi-chart has no licence file in its npm package.

## Next steps

* Fix PREVAIL using docs/prevail-review.html (section 10 has the order).
* When new worlds arrive: copy `site/inputs/` and `stores/prevail/formAssets/` from the fit's output, then
  `npm run worlds`, `node tests/check_worlds.mjs`, `npm run precompute`, `npm run build`; regenerate `tests/reference`
  only if the model itself changes, and rerun `npm run skadi` only if the form assets change shape.
* The validations use fixed Shiny-format references, so they check the engine, not the fitted worlds: that is what
  `tests/check_worlds.mjs` is for.
* Propose upstream: hoisting and the WebAssembly route to odin2/Skadi, a seeded monty-compatible `Random` to dust2-js
  (NOTES_FOR_SKADI.md).

## Key paths

`site/inputs/`, `stores/prevail/formAssets/`, `scripts/worlds_summary.mjs`, `site/worlds.json`,
`scripts/precompute.mjs`, `src/engine.js` (`worldBase`), `src/summary.js` (`worldSubset`, `IMMUNITY`), `src/reff.js`,
`src/fastsim.js`, `scripts/wasm_build.mjs`, `src/pages/explore.js`, `src/explore/vm.js`, `src/story/steps.js`,
`tests/check_worlds.mjs`, `tests/validate.mjs`, `tests/validate_wasm.mjs`, `tests/check_page.mjs`,
`.github/workflows/pages.yml`. Retired: `scripts/history.mjs`, `scripts/reconstruct.mjs`, `site/reconstruction.json`.
