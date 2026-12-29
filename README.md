# jicvp-web

The Jameel Institute Crisis Vaccination Planner (JICVP) as a static site, built with Skadi:
https://mrc-ide.github.io/jicvp-web/

It replaces the earlier planner, an R Shiny app (https://github.com/jameel-institute/jicvp). Arran Hamlet's PREVAIL
model (an odin2 model, https://github.com/jameel-institute/PREVAIL, version 0.6.7) is compiled to JavaScript by
Skadi's build, and from that to WebAssembly, and runs in your browser in a pool of Web Workers, so scenarios run live
with no server. The national defaults are precomputed with the same engine so the first view is instant.

* **Story** (`index.html`): what JICVP is for, told around Palestine and measles, then the 13 settings side by side (12 settings in humanitarian crisis and the United Kingdom as a benchmark).
* **Scenario explorer** (`explore.html`): a country, or a region, district or camp of a given size with a local
  immunity gap; routine immunisation year by year; a reactive campaign; introductions. Compared with routine
  immunisation maintained (or stopped) from the same fitted runs and random streams. It leads with the chance of a
  large outbreak and when it arrives, with ranges, single runs and a table of what drives the range. Shareable
  links, CSV, and "Print brief", which turns the current scenario into a report.
* **Country briefs** (`briefs.html`): printable national briefs for each setting.
* **Methods & about** (`methods.html`).

This is a prototype for discussion and its inputs are provisional. Diphtheria and pertussis are experimental.

## Starting immunity is fitted to serosurveys

Starting immunity comes from PREVAIL's calibration to serosurveys (blood-sample surveys of who carries antibodies),
run in R and written out with `PREVAIL::write_jicvp_inputs()` and `PREVAIL::write_jicvp_form_asset()`. The
calibration draws 200 parameter sets per country and disease from its posterior and runs each different one as a
full model history: 137 to 196 **fitted runs**, each weighted by the number of the 200 draws it stands for. Each has its own R0 (the basic reproduction number: how many people one case would
infect with no immunity), its own fitted parameters (`params`, laid over the form asset by `worldBase()` in
`src/engine.js`), its own state on 1 January 2026 and a weight. Every scenario run starts from one fitted run drawn by
weight, so ranges on the site carry the spread of the fit. Settings without a serosurvey of their own for a disease
borrow from those that have one.

The model has 21 age groups: single years of age under five, then five-year groups to 79, then 80 and over. Routine
doses go into the single year of their scheduled age, so immunity under routine vaccination stays where it is instead
of drifting.

R today is the effective reproduction number on 1 January 2026: how many people one case would infect, given the
immunity people have that day, maternal protection included. For UK measles it is 0.87 (0.80 to 1.01). UKHSA's 2023
risk assessment gives 0.48 to 0.83 for England outside London and 0.92 to 1.63 for London, across its assumptions
about how many children recorded as unvaccinated were in fact vaccinated.

The explorer's R0 control sets how readily the disease spreads from now on. It starts at the setting's own estimate (the
weighted median R0 of its fitted runs) and ranges over the range we considered plausible before fitting: 6 to 28
for measles, 0.9 to 7.5 for diphtheria and 2 to 35 for pertussis (`R0_RANGE` in `src/summary.js`). Each is the central 95% of the
prior on R0 applied in the fit (8 to 21, 1.1 to 6.3 and 3.4 to 24), rounded outward and widened. Every setting's own
estimate lies inside; single fitted runs spread wider (for measles the middle 95% of a setting's runs spans as much as 2.8 to 32). A chosen value
multiplies every fitted run's own R0 by chosen over estimate (`r0Factor` in a scenario), in both engines. Immunity today stays
exactly as fitted, and R today moves in proportion to R0; the factor is 1 at the estimate, where the precomputed results are
used. It is separate from the R0 each fitted run carries, which was estimated together with its immunity today.
`site/precomputed/r0_sweep.json` holds the chance of a large outbreak within five years and the median month it arrives, with
routine immunisation maintained and stopped, across the slider range, for the story.

Two diagnostics the fit does not produce, modelled infections against reported cases by year and the implied share
of infections reported, come from the site's earlier year-by-year reconstruction, kept as `site/reconstruction.json`
together with the earlier planner's starting immunity for comparison. `scripts/worlds_summary.mjs` carries them into
`site/worlds.json`, and the methods page labels them as such.
[docs/prevail-review.html](docs/prevail-review.html) is the review of PREVAIL 0.1.0's shipped inputs that led here.

## What's where

* `model/transmission_model.R`: PREVAIL's model, unchanged ([model/PROVENANCE.md](model/PROVENANCE.md)).
* `stores/prevail/`: the Skadi store: `model.R` (identical to the above), `config.json`, `forms.json` (country x
  disease) and `formAssets/<iso>__<disease>.json` (the 39 parameter sets the fitted runs sit on).
* `site/inputs/<ISO>_<disease>.json`: the fitted runs, written by PREVAIL in R.
* `site/meta.json`, `site/context/<ISO>.json`: settings, PREVAIL's parameter tables and version, population, coverage
  and reported cases, from `data-raw/export_meta.R` (reads the installed PREVAIL).
* `data-raw/reference_params.mjs`, `data-raw/reference_runs.R`: the validation references. The first writes, for four
  fitted runs, the exact parameters the site's scenario builder hands the model; the second runs PREVAIL in R on
  them and saves the result into `tests/reference/`.
* `scripts/worlds_summary.mjs`: the fitted runs -> `site/worlds.json`, the small summary every page reads (spreads of
  R today, R0 and susceptibility, the most and least immune thirds, whether the setting has its own serosurvey, and
  the reconstruction's diagnostics).
* `scripts/precompute.mjs`: national results -> `site/precomputed/`; `scripts/precompute_r0_sweep.mjs`: the R0 sweep -> `site/precomputed/r0_sweep.json`.
* `src/ages.js`: age groups read from each inputs file's `age_breaks`; `src/engine.js`: scenario parameters (a port
  of `PREVAIL::prepare_future_data()` without its multi-year seeding bug, plus campaigns, custom populations and
  fitted runs) and the run loop; `src/rng.js`: monty's xoshiro256+ and binomial (draw for draw with R); `src/sim.js`:
  the JavaScript stepping loop; `src/fastsim.js`, `src/wasm/`: the WebAssembly model; `src/reff.js`: the
  reproduction number; `src/summary.js`: quantiles and paired contrasts; `src/worker.js`, `src/pool.js`: the worker
  pool.
* `src/pages/*.js`, `src/explore/`, `src/story/`, `src/briefs/`, `src/methods/`, `*.html`, `partials/`: the pages.
  Charts are skadi-chart (`src/charts.js`). Shares by age (immunity, susceptibility) show all 21 groups; counts by
  age (infections, people) add the single years under five into one 0-4 group.
* `src/scss/`, `src/css/`, `src/tokens.css`: the look is DAEDALUS's: its own SCSS compiled with CoreUI
  (`scripts/theme.mjs`), then the site's. [src/css/README.md](src/css/README.md) says how to mark things up.
* `tests/validate.mjs`, `tests/validate_wasm.mjs`: the browser model against PREVAIL in R, draw for draw;
  `tests/check_worlds.mjs`: R today computed by the tool against PREVAIL's, run by run; `tests/check_page.mjs`:
  headless Chrome check of the built site.

## Building it

Needs Node 22+ and either docker (for odin.api, as skadi-action does) or R with odin2 from
`mrc-ide/odin2@52a037f` (the commit odin.api installs; `scripts/odin_api_local.mjs` then stands in for odin.api).

```sh
npm ci
npm run skadi        # Skadi's builder: odin.api compiles stores/prevail/model.R, validates the store -> build/
npm run wasm         # the Skadi-built model -> build/model.wasm
npm run validate     # R today run by run, then the browser model (JavaScript and WebAssembly) vs PREVAIL in R (~3 min)
npm run build        # dist/
npm run serve        # http://127.0.0.1:8000
CHROME=google-chrome npm test -- http://127.0.0.1:8000/   # headless check, needs the server running
```

Without docker or R, take the Skadi build from CI: `gh run download <run id> -n skadi-build -D build`.

To redo the inputs (when PREVAIL, the data or the fit change):

```sh
# write the fitted runs with PREVAIL::write_jicvp_inputs() and write_jicvp_form_asset() into site/inputs/ and
# stores/prevail/formAssets/, then
PREVAIL_SHA=<commit> Rscript data-raw/export_meta.R   # site/meta.json, site/context/, stores/prevail/forms.json
npm run worlds -- path/to/predicted_immunity.csv    # site/worlds.json
                         # (or set PREDICTED_IMMUNITY; with neither, the serosurvey flags already in the file are kept)
npm run skadi && npm run wasm
node data-raw/reference_params.mjs && Rscript data-raw/reference_runs.R   # validation references
npm run validate
npm run precompute       # 200 runs x 3 scenarios x 13 settings x 3 diseases (~5 min), then the R0 sweep (~15 min) -> site/precomputed
```

The GitHub Action (`.github/workflows/pages.yml`) runs the Skadi build, the WebAssembly build, both validations, the
site build and the headless check, then deploys `dist/` to Pages. Docs-only commits don't redeploy.

## Validation

`tests/validate.mjs` and `tests/validate_wasm.mjs` check that the model in the browser is PREVAIL: for four fitted
runs (UK measles, Palestine measles, Afghanistan diphtheria, Sudan pertussis) and two scenarios, and four more with the run's R0 scaled by a factor below or above 1 (the R0 control), every daily
infection count is identical to PREVAIL 0.6.7 in R for particles started from R's generator state, for the
Skadi-built JavaScript, the faster hoisted JavaScript and the WebAssembly build. The parameters are the site's own:
the validation also checks, field by field, that what R ran is exactly what the site builds for that run. That says
the engine is right. It says nothing about whether the fitted inputs are right: for that there is one benchmark
(UK measles against UKHSA) and `tests/check_worlds.mjs`, which checks that the reproduction number the tool computes
from each fitted run's state and `params` matches the `reff` PREVAIL stored in it.
