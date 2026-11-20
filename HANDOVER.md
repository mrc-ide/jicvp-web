# Handover

## Goal

A new version of JICVP (the Jameel Institute Crisis Vaccination Planner, previously a Shiny app at
`jameel-institute/jicvp`) as a fast static site built with Skadi, like the cholera AA explorer v2: PREVAIL's odin2
model compiled to JavaScript by Skadi's build and run live in the browser, plus precomputed JSON for what doesn't need
to be live. It opens with a scrollytelling story, has a full scenario explorer, situation-report style country briefs
and a methods/about page, with the look of DAEDALUS. Private repo `mrc-ide/jicvp-web`, public Pages site.

## Done and checked

* **Model:** PREVAIL's `transmission_model.R` (jameel-institute/PREVAIL@89434e3) unchanged in the Skadi store; Skadi's
  builder (`mrc-ide/skadi@21358ec`) compiles it and validates the 39 country x disease form assets. No browser patch
  needed. Locally the builder runs without docker through `scripts/odin_api_local.mjs`; CI uses docker odin.api.
* **Validation:** `tests/validate.mjs` reproduces PREVAIL in R (dust2/C++) draw for draw: 32/32 checks, 140,160 daily
  infection counts identical over 4 settings, for the Skadi build and the faster hoisted build, from R's prepared
  parameters *and* from this site's own scenario builder; deterministic mode within ~1e-15 (`tests/validation_results.md`).
* **Explorer:** live runs in a worker pool, paired comparison on common random numbers, progressive drawing, URL
  state, CSV, R-code dialog. 24 runs per scenario by default (16-96); ~0.35 s per 5-year run per core in V8.
* **Precomputed:** 100 runs per scenario (maintained / halved / stopped) x 13 countries x 3 diseases, 5 years, plus
  deterministic no-introduction runs (`scripts/precompute.mjs`, same engine and model as the browser).
* **Briefs:** all 13 settings, generated key messages, transparent ranking replacing the old 0-100 risk score, print
  to 3 A4 pages, CSV.
* Headless checks at desktop and phone widths, light and dark, no console errors or third-party requests.

## The big open issue: starting immunity

PREVAIL's historical reconstruction (transmission at R0 until 1980, then only WHO-*reported* cases seeded yearly)
leaves effective susceptibility well above 1/R0 for every disease in every setting, even the UK: effective R at the
start is ~2.5-7 for measles, ~1.1-3.3 for diphtheria and ~10-11 for pertussis (only diphtheria at R0 = 1 is below 1).
So any introduction gives a large epidemic within weeks, whatever happens to routine immunisation, and absolute totals
are implausibly large (pertussis totals exceed the population through reinfection). The site is honest about this
(notice band, caveats, methods) and leads with *differences between scenarios*, which are robust and interesting: the
first wave looks the same either way, and stopping routine immunisation shows up later, as a resurgence in years 3-5
that falls on young children (e.g. Palestine measles +~530k infections over 5 years, under-5 infections roughly
doubling). But the absolute numbers need fixing in PREVAIL before this goes beyond a prototype: e.g. scale reported
cases by an under-reporting factor in the reconstruction, keep transmission on after 1980, or calibrate starting
immunity to serosurveys (PREVAIL already has a serosurvey likelihood). When PREVAIL changes, rerun
`data-raw/export_inputs.R`, `npm run precompute` and regenerate `tests/reference`.

## What changed from the Shiny app (bugs fixed, worth telling Arran)

* "Vaccination coverage (%)" was used as a multiplier (50% meant 50x pre-crisis); now a share of pre-crisis, 0-200%.
* Introductions in more than one year were mis-timed by `prepare_future_data()` (one year's seeds applied every day
  for a year); the site's builder places each introduction on its own day (validated against R for single-year seeding).
* The default scenario seeded nothing, so the default run had zero cases; now 10 introduced infections.
* Bands were a 95% CI of the mean of 10 runs drawn round a median; now 2.5-97.5% of runs, and differences are paired
  within runs, never differences of medians.
* The comparison tab's "susceptibility" was a weighted mean of per-age shares (overstated), its "HIT" bar was 1/R0,
  and the text said 10 runs and 10 seeds when the code used 5 and 1. Replaced by the briefs' transparent metrics.
* "Population size" did nothing; removed. The time axis was hard-coded to start 1 Jan 2024; now months from the start.
* For the PREVAIL team: dust2-js's own binomial is biased for PREVAIL (non-integer compartments), the S waning rule
  differs from the other compartments, `age_vaccination_beta_modifier` is 1.8 for GBR pertussis in one stratum, and
  `src/` in PREVAIL has Windows `.o`/`.dll` files that break installs on Linux. Details in NOTES_FOR_SKADI.md and
  the methods page.

* Found by the agent writing the methods page from PREVAIL's code and inputs, **not yet checked by me or Arran**, so
  kept off the public page (which only says these points are under review): vaccine protection values look assigned
  with short- and long-term swapped across strata; for measles the dose-2 values seem used for both doses; one
  pertussis stratum's protection is 1.75 (two doses' values added); `prop_severe` is the literature value / 100 and
  `prop_complications` reuses it; maternal protection is scaled down so far it has a negligible effect; contact
  matrices for Haiti and Somalia are the all-country average; coverage inputs are the median of admin, official and
  WUENIC, not WUENIC alone.

## Open decisions

* Starting immunity (above): fix in PREVAIL, or add an explicit "historical under-reporting" assumption?
* Default horizon 5 years (to show the resurgence) and 24 runs per scenario in the explorer: right trade-off?
* Ranking in the briefs uses extra infections per 100,000 when routine immunisation stops; alternatives are under-5
  extra infections or relative increase.
* The reactive campaign (one more dose to a share of the targeted ages over 30 days, all strata, on top of routine) is
  a site feature, not in PREVAIL; check it matches how the team would model an SIA.
* Contributor affiliations and contact: the Shiny app's about.md and methods.Rmd disagree; the site uses methods.Rmd
  and says so. GBR is included as in the original (a non-crisis comparator).
* Imperial Sans is self-hosted as DAEDALUS does; fine on an Imperial/Jameel domain, check with brand if hosted
  elsewhere. skadi-chart has no licence file in its npm package.

## Next steps

* Decide the starting-immunity question with Arran, then regenerate inputs, precompute and references.
* Phone timings: the explorer was timed on a desktop (and a 4x CPU slowdown in headless Chrome, which may not slow
  workers); try real phones and reduce default runs on small devices if needed.
* Propose the generated-code hoisting to odin2's JS backend and a monty-compatible seeded `Random` to dust2-js.

## Key paths

`stores/prevail/`, `site/`, `src/engine.js`, `src/rng.js`, `src/pool.js`, `src/worker.js`, `src/pages/*.js`,
`scripts/skadi_build.sh`, `scripts/precompute.mjs`, `scripts/build.mjs`, `data-raw/export_inputs.R`,
`tests/validate.mjs`, `tests/check_page.mjs`, `.github/workflows/pages.yml`.
