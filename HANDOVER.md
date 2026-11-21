# Handover

## Goal

A new version of JICVP (the Jameel Institute Crisis Vaccination Planner, previously a Shiny app at
`jameel-institute/jicvp`) as a fast static site built with Skadi: PREVAIL's odin2 model compiled to JavaScript by
Skadi's build and run live in the browser, plus precomputed JSON for what doesn't need to be live. A scrollytelling
story, a scenario explorer, country briefs and a methods page, looking like DAEDALUS. Private repo
`mrc-ide/jicvp-web`, public Pages site https://mrc-ide.github.io/jicvp-web/.

## Where it stands (v2.1, 20 Nov 2026)

v2.0 reproduced the Shiny app's results faithfully, and they were not believable: large outbreaks within weeks in
every setting whatever happened to vaccination. v2.1 fixes that at the source and reworks the site round uncertainty.

* **Inputs rebuilt.** The implausible results came from how PREVAIL 0.1.0's inputs were built, not from its
  equations: transmission switched off since 1980, vaccination rates that could not reach reported coverage, doses
  given at the wrong ages or not at all, protection values in the wrong strata. All listed, with code pointers, in
  [NOTES_FOR_PREVAIL.md](NOTES_FOR_PREVAIL.md). The site now re-runs the 1950-2025 history itself with the model
  unchanged and the inputs rebuilt (`scripts/history.mjs`, `scripts/reconstruct.mjs`).
* **One benchmark.** UK measles: R = 0.95 (0.62 to 1.09), 6.8% susceptible, against UKHSA's 2023 risk assessment for
  England (R 0.45 to 0.90, 0.92 to 1.6 in London; 2.5 to 3.6% susceptible outside London, 4 to 6.4% in London):
  overlapping, ours a little higher in the middle and with more susceptible adults. The shipped inputs had 8.0
  and 34%.
* **Uncertainty built in.** 70 / 30 / 40 "worlds" per country for measles / diphtheria / pertussis, differing in R0
  (PREVAIL's own table's range), in how far coverage data are trusted (odds of vaccination x 0.5 to 2; x2 is
  UKHSA's "50% of those recorded unvaccinated are vaccinated") and by chance. Each run draws one; scenarios are
  paired. The pages lead with the chance of a large outbreak and when, with ranges, single runs, and a table of what
  drives the range.
* **Sub-national use.** The explorer takes a population size (a region, district or camp) and a local immunity gap,
  and "Print brief" turns any scenario into a report.
* **Speed.** The Skadi-built JavaScript is transpiled mechanically to WebAssembly (`scripts/wasm_build.mjs`,
  bit-identical, about four times faster). A live scenario (32 three-year runs) takes about 0.2 s on a laptop, from
  5 s before; the national defaults appear at once from precomputed results.
* **Look.** DAEDALUS's own SCSS compiled with CoreUI is the stylesheet's first layer; rail, header, globe, form
  panel, cards and controls are its components (`src/css/README.md`).
* **Checked:** both validations pass (JavaScript 32/32, WebAssembly 16/16: every daily infection count identical to
  PREVAIL in R on the reference runs); headless page check at desktop and phone widths.

## What the corrected picture says (measles)

R today, middle of the worlds (range): where measles circulates it sits round 1, as it should (DRC 1.05, Afghanistan
1.01, Chad 1.01, Sudan 0.95, Somalia 1.32). UK 0.95 (0.62 to 1.09), Burkina Faso 0.92, Palestine 0.88 (0.59 to 1.10):
just below 1 in most worlds. Haiti 3.0 (1.9 to 4.3; no measles since 2001), PNG 2.5, Venezuela 1.49, Guatemala 1.35,
Myanmar 1.34: transmission interrupted and gaps open. If routine immunisation stops in Palestine: almost nothing in
year 1, a large outbreak in more than half of runs by the end of year 2 and nearly all by year 3 (typically after
2.0 years, 1.2 to 2.9); maintained, about 1 run in 5 within 5 years.

## Open questions, most important first

1. **The reconstruction should move into PREVAIL.** Every choice in `scripts/history.mjs` is a judgement made to
   get a usable site: the 2-per-million rule for when a disease was circulating; `h = a c / (1 - c)`; DTP2 as the
   mean of DTP1 and DTP3; which table row each dose uses; no measles vaccine waning; SIAs as an annual rate;
   importations as reported cases with a floor of 10 a year. Ideally these become fixes in PREVAIL's pipeline and
   the site goes back to consuming PREVAIL's outputs.
2. **One benchmark is not a calibration.** Nothing is fitted to serosurveys or to observed outbreaks, and the UK
   agreement is on R, not on who is susceptible (the site has more susceptible adults than UKHSA). Haiti and PNG
   at R of 2.5 to 3.0 depend on thin SIA data (their follow-up campaigns look under-represented) and on low
   importation in reality; worth a sanity check against PAHO/WHO risk assessments.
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

* Fix PREVAIL using docs/prevail-review.html (section 10 has the order); then the site can consume PREVAIL's outputs again.
* If PREVAIL, the data or the assumptions change: re-export (`data-raw/*.R`), `npm run reconstruct`,
  `npm run precompute`; regenerate `tests/reference` only if the model itself changes.
* Calibrate where data exist (serosurveys; the UK and the Americas for measles).
* Propose upstream: hoisting and the WebAssembly route to odin2/Skadi, a seeded monty-compatible `Random` to dust2-js
  (NOTES_FOR_SKADI.md).

## Key paths

`scripts/history.mjs`, `scripts/reconstruct.mjs`, `scripts/precompute.mjs`, `src/engine.js`, `src/reff.js`,
`src/fastsim.js`, `scripts/wasm_build.mjs`, `src/pages/explore.js`, `src/explore/vm.js`, `site/reconstruction.json`,
`tests/validate.mjs`, `tests/validate_wasm.mjs`, `tests/check_page.mjs`, `.github/workflows/pages.yml`.
