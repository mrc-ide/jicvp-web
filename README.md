# jicvp-web

The Jameel Institute Crisis Vaccination Planner (JICVP) as a static site, built with Skadi:
https://mrc-ide.github.io/jicvp-web/

It replaces the Shiny app (https://github.com/jameel-institute/jicvp). Arran Hamlet's PREVAIL model (an odin2 model,
https://github.com/jameel-institute/PREVAIL) is compiled to JavaScript by Skadi's build, and from that to WebAssembly,
and runs in your browser in a pool of Web Workers, so scenarios run live with no server. The national defaults are
precomputed with the same engine so the first view is instant.

* **Story** (`index.html`): what JICVP is for, told around Palestine and measles, then the 13 settings side by side.
* **Scenario explorer** (`explore.html`): a country, or a region, district or camp of a given size with a local
  immunity gap; routine immunisation year by year; a reactive campaign; introductions. Compared with routine
  immunisation maintained (or stopped) on the same fitted worlds and random streams. It leads with the chance of a
  large outbreak and when it arrives, with ranges, single runs and a table of what drives the range. Shareable
  links, CSV, and "Print brief", which turns the current scenario into a report.
* **Country briefs** (`briefs.html`): printable national briefs for each setting.
* **Methods & about** (`methods.html`).

This is a prototype for discussion. The model's inputs were rebuilt for this site (see below and
[NOTES_FOR_PREVAIL.md](NOTES_FOR_PREVAIL.md)) and those choices are provisional. [docs/prevail-review.html](docs/prevail-review.html) explains every problem found
in PREVAIL 0.1.0 and what the site does instead.
Diphtheria and pertussis are experimental.

## Starting immunity is fitted to serosurveys

The inputs the Shiny app shipped gave implausible results (a reproduction number of 2.4 to 8 for measles everywhere,
8.0 for the UK), for reasons listed in [NOTES_FOR_PREVAIL.md](NOTES_FOR_PREVAIL.md). Starting immunity now comes
from PREVAIL's calibration to serosurveys, run in R and written out with `PREVAIL::write_jicvp_inputs()` and
`PREVAIL::write_jicvp_form_asset()`. Each country x disease ships 137 to 196 "worlds": one posterior draw each, with
its own R0, its own fitted parameters (`params`, laid over the form asset by `worldBase()` in `src/engine.js`), its
own state at the start of 2026 and a weight. Every model run draws one world by weight, so ranges on the site carry
the spread of the fit. Settings without a serosurvey of their own for a disease borrow from those that have one.
For the UK it gives a measles reproduction number of 0.87 (0.80 to 1.01); UKHSA's 2023 risk assessment has 0.48 to 0.83
outside London and 0.92 to 1.6 in London (0.45 to 0.90 across England), so the two overlap and ours is a little higher in the middle.

The site's earlier year-by-year reconstruction (`scripts/history.mjs`, `scripts/reconstruct.mjs`,
`site/reconstruction.json`) is retired as the source of starting immunity. It is kept only for the two diagnostics
no fit produces: modelled infections against reported cases by year, and the implied share of infections reported.
`scripts/worlds_summary.mjs` carries those into `site/worlds.json`, the small summary every page reads.

## What's where

* `model/transmission_model.R`: PREVAIL's model, unchanged ([model/PROVENANCE.md](model/PROVENANCE.md)).
* `stores/prevail/`: the Skadi store: `model.R` (identical to the above), `config.json`, `forms.json` (country x
  disease) and `formAssets/<iso>__<disease>.json` (the 39 scenario-independent parameter sets).
* `data-raw/`: the scripts that make the validation references and the retired exports. `reference_params.mjs`
  writes, for four fitted worlds, the exact parameters the site's own scenario builder hands the model;
  `reference_runs.R` runs PREVAIL 0.6.7 in R on those same parameters and saves what it got, into
  `tests/reference/`. Neither needs the Shiny app. `export_inputs.R` (form assets, display data, `site/meta.json`),
  `export_history.R` and `export_vaccination.R` belong to the retired reconstruction.
* `site/inputs/<ISO>_<disease>.json`, `stores/prevail/formAssets/<iso>__<disease>.json`: the fitted worlds and the
  parameters they sit on, written upstream by PREVAIL in R.
* `scripts/worlds_summary.mjs`: the worlds -> `site/worlds.json` (what the pages read: spreads of R today, R0 and
  susceptibility, the more- and less-immune thirds, whether the setting has its own serosurvey, and the retired
  reconstruction's diagnostics). `scripts/history.mjs`, `scripts/reconstruct.mjs` are retired (see above).
* `scripts/precompute.mjs`: national results -> `site/precomputed/`.
* `src/engine.js`: scenario parameters (a port of `PREVAIL::prepare_future_data()` without its multi-year seeding
  bug, plus campaigns, custom populations, worlds) and the run loop; `src/rng.js`: monty's xoshiro256+ and binomial
  (draw for draw with R); `src/sim.js`: the JavaScript stepping loop; `src/fastsim.js`, `src/wasm/`: the WebAssembly
  model; `src/reff.js`: the reproduction number; `src/summary.js`: quantiles and paired contrasts; `src/worker.js`,
  `src/pool.js`: the worker pool.
* `src/pages/*.js`, `src/explore/`, `src/story/`, `src/briefs/`, `src/methods/`, `*.html`, `partials/`: the pages.
  Charts are skadi-chart (`src/charts.js`).
* `src/scss/`, `src/css/`, `src/tokens.css`: the look is DAEDALUS's: its own SCSS compiled with CoreUI
  (`scripts/theme.mjs`), then the site's. [src/css/README.md](src/css/README.md) says how to mark things up.
* `tests/validate.mjs`, `tests/validate_wasm.mjs`: the browser model against PREVAIL in R, draw for draw;
  `tests/check_page.mjs`: headless Chrome check of the built site.
* [NOTES_FOR_SKADI.md](NOTES_FOR_SKADI.md), [NOTES_FOR_PREVAIL.md](NOTES_FOR_PREVAIL.md), [HANDOVER.md](HANDOVER.md).

## Building it

Needs Node 22+ and either docker (for odin.api, as skadi-action does) or R with odin2 from
`mrc-ide/odin2@52a037f` (the commit odin.api installs; `scripts/odin_api_local.mjs` then stands in for odin.api).

```sh
npm ci
npm run skadi        # Skadi's builder: odin.api compiles stores/prevail/model.R, validates the store -> build/
npm run wasm         # the Skadi-built model -> build/model.wasm
npm run validate     # browser model (JavaScript and WebAssembly) vs PREVAIL in R, draw for draw (~3 min)
npm run build        # dist/
npm run serve        # http://127.0.0.1:8000
CHROME=google-chrome npm test -- http://127.0.0.1:8000/   # headless check, needs the server running
```

Without docker or R, take the Skadi build from CI: `gh run download <run id> -n skadi-build -D build`.

To redo the inputs (only if PREVAIL, the data or the fit change):

```sh
JICVP_DIR=/path/to/jicvp Rscript data-raw/export_inputs.R     # needs PREVAIL installed
JICVP_DIR=/path/to/jicvp Rscript data-raw/export_history.R
Rscript data-raw/export_vaccination.R
# copy the fitted worlds into site/inputs/ and stores/prevail/formAssets/, then
npm run worlds -- path/to/predicted_immunity.csv   # site/worlds.json, the summary the pages read
                         # (or set PREDICTED_IMMUNITY; with neither, the serosurvey flags already in the file are kept)
node tests/check_worlds.mjs   # the tool's R today vs PREVAIL's, world by world
npm run precompute       # 200 runs x 3 scenarios x 39 settings, ~4 min -> site/precomputed
```

The GitHub Action (`.github/workflows/pages.yml`) runs the Skadi build, the WebAssembly build, both validations, the
site build and the headless check, then deploys `dist/` to Pages. Docs-only commits don't redeploy.

## Validation

`tests/validate.mjs` and `tests/validate_wasm.mjs` check that the model in the browser is PREVAIL: for four fitted
worlds (UK measles, Palestine measles, Afghanistan diphtheria, Sudan pertussis) and two scenarios, every daily
infection count is identical to PREVAIL 0.6.7 in R for particles started from R's generator state, for the
Skadi-built JavaScript, the faster hoisted JavaScript and the WebAssembly build. The parameters are the site's own:
the validation also checks, field by field, that what R ran is exactly what the site builds for that world. That says
the engine is right. It says nothing about whether the fitted inputs are right: for that there is one benchmark
(UK measles against UKHSA) and `tests/check_worlds.mjs`, which checks that the reproduction number the tool computes
from each world's state and `params` matches the `reff` PREVAIL stored in it.
