# jicvp-web

The Jameel Institute Crisis Vaccination Planner (JICVP) as a static site, built with Skadi. It replaces the Shiny app
(https://github.com/jameel-institute/jicvp): Arran Hamlet's PREVAIL model (an odin2 model,
https://github.com/jameel-institute/PREVAIL) is compiled to JavaScript by Skadi's build and runs in your browser, in a
pool of Web Workers, so scenarios run live with no server. What doesn't need to be live is precomputed into JSON with the
same engine.

* **Story** (`index.html`): what JICVP is for, told as a scrollytelling page around Palestine and measles, then the
  13 settings side by side.
* **Scenario explorer** (`explore.html`): pick a setting, disease and R<sub>0</sub>, set routine immunisation year by
  year (stopped, partial, maintained, catch-up), when infections are introduced and an optional reactive campaign; the
  model runs live and is compared with pre-crisis vaccination (or with vaccination stopped) on the same random
  streams. Shareable links, CSV download and the equivalent PREVAIL call in R.
* **Country briefs** (`briefs.html`): situation-report style, printable briefs for each setting across measles,
  diphtheria and pertussis (precomputed: 100 runs per scenario).
* **Methods & about** (`methods.html`).

Results are preliminary and the starting immunity PREVAIL reconstructs probably overstates susceptibility (see
`HANDOVER.md` and the methods page). This is a prototype for discussion.

## What's where

* `model/transmission_model.R`: PREVAIL's model, unchanged ([model/PROVENANCE.md](model/PROVENANCE.md)).
* `stores/prevail/`: the Skadi store: `model.R` (identical to the above), `config.json`, `forms.json` (country x
  disease) and `formAssets/<iso>__<disease>.json` (the 39 scenario-independent parameter sets).
* `site/inputs/<ISO>_<disease>.json`: starting immunity for each R<sub>0</sub>, pre-crisis vaccination rates, where
  introduced infections go. `site/context/<ISO>.json`: WPP population, WUENIC coverage, WHO reported cases.
  `site/meta.json`: countries, diseases, parameter tables, provenance. All written by `data-raw/export_inputs.R`.
* `site/precomputed/<ISO>.json`, `overview.json`: the briefs and story numbers, from `scripts/precompute.mjs`.
* `src/engine.js`: scenario parameters (a port of `PREVAIL::prepare_future_data()` without its multi-year seeding
  bug, plus reactive campaigns) and the run loop; `src/rng.js`: monty's xoshiro256+ and binomial (draw-for-draw with R);
  `src/summary.js`: quantiles and paired contrasts; `src/worker.js`, `src/pool.js`: the worker pool.
* `src/pages/*.js`, `src/css/*.css`, `*.html`, `partials/`: the pages. Charts are skadi-chart (`src/charts.js`).
* `tests/validate.mjs`: the browser model against PREVAIL in R, draw for draw (`tests/reference/` from
  `data-raw/reference_runs.R`); `tests/check_page.mjs`: headless Chrome check of the built site.
* [NOTES_FOR_SKADI.md](NOTES_FOR_SKADI.md): things that came up using Skadi, odin2-js, dust2-js and skadi-chart.

## Building it

Needs Node 22+ and either docker (for odin.api, as skadi-action does) or R with odin2 from
`mrc-ide/odin2@52a037f` (the commit odin.api installs; `scripts/odin_api_local.mjs` then stands in for odin.api).

```sh
npm ci
npm run skadi        # Skadi's builder: odin.api compiles stores/prevail/model.R, validates the store -> build/
npm run validate     # browser model vs PREVAIL in R, draw for draw (~2 min)
npm run build        # dist/
npm run serve        # http://127.0.0.1:8000
CHROME=google-chrome npm test -- http://127.0.0.1:8000/   # headless check, needs the server running
```

Without docker or R, take the Skadi build from CI: `gh run download <run id> -n skadi-build -D build`.

To redo the inputs or the precomputed results (only needed if PREVAIL or the JICVP inputs change):

```sh
JICVP_DIR=/path/to/jicvp Rscript data-raw/export_inputs.R     # needs PREVAIL installed
npm run precompute                                             # ~7 min on 22 cores; --runs 100 by default
JICVP_DIR=/path/to/jicvp Rscript data-raw/reference_runs.R PSE measles 15   # new validation references
```

The GitHub Action (`.github/workflows/pages.yml`) runs the Skadi build, the validation, the build and the headless
check, then deploys `dist/` to Pages. Docs-only commits don't redeploy.

## Model and data

PREVAIL is a stochastic, daily, age (17 groups) x vaccination stratum x risk group SEIR model with severe infection and
recovery with complications, births, ageing, deaths, routine vaccination and waning. Each country x disease x
R<sub>0</sub> starts from a historical reconstruction (1950-2025) from UN WPP 2024 demography, WHO/UNICEF coverage and
WHO reported cases, made by the JICVP authors. Full details on the methods page.
