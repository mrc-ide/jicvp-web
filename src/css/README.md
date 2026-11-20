# Styles: how to mark things up

The site's look is DAEDALUS Explore's. The stylesheet is built in three layers (`src/style.css`):

1. **Theme**: DAEDALUS's own SCSS compiled with CoreUI 5.2 (`src/scss/theme.scss`, by `scripts/theme.mjs`; provenance
   in `src/scss/daedalus/README.md`). It supplies the header, icon rail, cards, buttons, button groups, selects,
   ranges, switches, alerts, accordions, progress bars, spinners, tooltips and CoreUI's utility classes.
2. **Tokens** (`src/tokens.css`): chart and data colours (`--sc-*`, `--cat-*`, `--imm-*`, `--chart-*`, ...; do not
   repoint these) and UI aliases (`--bg-*`, `--text-*`, `--border*`, `--space-*`, ...) that resolve to the theme's
   `--cui-*` properties.
3. **JICVP CSS**: `base.css` (what every page shares and CoreUI has no class for), then one file of layout per page.

Rule of thumb: use a CoreUI class if there is one; use a class from `base.css` otherwise; add page CSS only for
layout. Utilities available without responsive variants: spacing (`mt-3`, `px-2`, `gap-3`, `ms-auto`), text
(`text-muted`, `small`, `fs-2`, `fw-semibold`), borders, `w-100`. With variants (`-sm-`, `-lg-`, ...): `d-*`,
`flex-row/column`, `flex-wrap`, `justify-content-*`, `align-items-*`, `gap-*`, `text-start/center/end`.
CoreUI's grid (`.row`, `.col-*`), `.table`, dropdowns, modals and navbars are not compiled in: re-enable a line in
`src/scss/theme.scss` if you need one.

## Page shell

```html
<html lang="en-GB" data-coreui-theme="light">
<head><!--#head--> ... </head>
<body data-page="explore">              <!-- data-globe="hero": globe at full strength until scrolled; "quiet": 10% -->
<!--#header-->                          <!-- rail + 70px header + notice band; opens .wrapper > .body -->
<main id="main" class="container-xxl">  <!-- full width with 1.5rem padding, as DAEDALUS; add <div class="wrap"> to cap at 1320px -->
  ...
</main>
<!--#footer-->                          <!-- closes .body and .wrapper; logo strip, dark footer, globe backdrop -->
```

Page heading row (DAEDALUS "Results"): `<div class="d-flex flex-wrap mb-3 gap-3 heading-row">` holding
`<h1 class="fs-2 mb-0 me-auto">` and action buttons. An optional `<p class="kicker">` goes above the h1.

## Icons

CoreUI's free set, the one DAEDALUS uses. In HTML: `<!--icon:cilChartLine icon-lg text-muted-->` (build-time
include, `scripts/icons.mjs`). In JavaScript: `icon("cilPencil", "ms-2")` from `src/icons.js` (add the icon to its
import list). Sizes `icon-sm`, default 1rem, `icon-lg`, `icon-xl`. Space them from text with `me-2` / `ms-1`.
`<!--icon:help help-icon opacity-50-->` is the circled question mark.

## Buttons

| Use | Classes |
|---|---|
| Primary action (DAEDALUS "Run →") | `btn btn-primary` (+ `btn-lg`), trailing `<!--icon:cilArrowRight-->` |
| Secondary action beside it | `btn btn-outline-primary` (+ `btn-lg`) |
| Header / toolbar action (Download, R code) | `btn btn-light btn-scenario-header`, leading icon with `text-muted me-2` |
| Quiet action (Reset, Copy) | `btn btn-sm btn-ghost-secondary` |
| Toggle chip | `btn btn-sm btn-outline-primary` with `aria-pressed="true|false"`, inside `<div class="chips">` |
| Close | `btn-close` |

## Form controls (DAEDALUS's parameter form)

A form is `<div class="inputs">` (flex, 1rem gaps) of control rows. Inside the explorer's panel every row takes the
full width. A group heading is `<h3 class="inputs-title">`.

**Control row**: label line, control, optional help text.

```html
<div class="field-container">
  <div class="field-label">
    <span class="form-icon"><!--icon:cilGlobeAlt parameter-icon text-muted--></span>      <!-- optional -->
    <label class="form-label" for="x">Country</label>
    <output class="field-value" for="x" id="x-out">10</output>                             <!-- optional, right -->
    <button type="button" class="tooltip-help-trigger" aria-label="About ..." data-tip="Help text shown in a tooltip."><!--icon:help help-icon opacity-50--></button>  <!-- optional, right -->
  </div>
  CONTROL
  <p class="form-text">Help text under the control.</p>                                    <!-- optional -->
</div>
```

| Control | Markup for CONTROL |
|---|---|
| Select | `<select class="form-select form-select-lg" id="x">` |
| Segmented | `<div class="btn-group" role="group" aria-labelledby="x-label" id="x">` filled with `segmented("name", [[value, label], ...])` from `src/ui.js`, i.e. `<input type="radio" class="btn-check" name id value><label class="btn btn-outline-primary" for>` pairs. Add `button-group-container` to the row (DAEDALUS's grey fill for unselected options), label the row with `<span class="form-label" id="x-label">`. Options share the width equally; `btn-group-fit` sizes them by their text; `btn-group-sm` is the small one for card headers. |
| Slider | `<input type="range" class="form-range" id="x" min max step>` with the value in `.field-value` |
| Number | `<input type="number" class="form-control" id="x">` |
| Switch | `<div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="x"><label class="form-check-label" for="x">Label</label></div>` (`form-switch-sm` in card headers) |
| Tooltip | `data-tip="text"` on any focusable element |
| Advanced options | `<div class="accordion"><details class="accordion-item"><summary class="accordion-button">Title</summary><div class="accordion-body">...</div></details></div>` |

**Form panel** (DAEDALUS "Simulate a new scenario", the explorer's control panel): `<aside class="overlay">` with
`<h2 class="h3">`, a `<p>`, then `.inputs`.

## Cards

```html
<article class="card">
  <div class="card-header"><!--icon:cilChartLine icon-lg--><h3 class="card-title">Title</h3>
    <div class="card-tools no-print">switches, small button group</div>                    <!-- optional, right -->
  </div>
  <div class="card-body">...</div>
</article>
```

Cards are translucent (`--bg-card`), so the globe shows through. For a card that is read as a page use
`background: var(--bg-glass)`.

**Chart card**: a card whose body holds, in order, `<ul class="legend">`, `<div class="chart chart-sm|chart-lg"
role="img" aria-labelledby="...">`, `<div class="fig-foot">` with `<p class="fig-caption">`,
`<p class="how-to-read">` and `<details class="table-view"><summary>Show the data as a table</summary><div
class="table-slot"></div></details>`. `src/charts.js` fills `.legend`, `.chart` and `.table-slot`. A chart outside a
card uses `<div class="fig-head"><h3 class="fig-title">` above it instead.

**Stat tile** (DAEDALUS's "TOTAL 505% of GDP": spaced capitals over a large light figure):

```html
<dl class="tiles">
  <div class="tile kpi-hero">                      <!-- kpi-hero: the 5rem figure; without it 3.5rem -->
    <dt>Infections over 5 years</dt>
    <dd class="tile-value">2.12m<span class="unit">per scenario</span></dd>
    <dd class="tile-ci">95% interval 2.11m to 2.15m</dd>
    <dd class="tile-delta delta-worse">▲ +34% infections</dd>     <!-- or delta-better -->
    <dd class="tile-sub">37,000 per 100,000 people</dd>
  </div>
</dl>
```

Tiles are bordered boxes by default; inside a card (`.ex-tiles`) they are bare and their rows line up.

**Summary bar** (DAEDALUS's parameter bar): `<div class="heading-row"><div class="card">`, containing
`<div class="card-header h-100 align-content-center"><button class="btn btn-secondary parameters-button btn-scenario-header">Change <icon></button></div>`
then `<div class="card-body py-2 d-flex align-items-center"><p class="card-text d-flex gap-3 flex-wrap">` of
`<span class="d-flex align-items-center"><icon class="text-muted"><span class="ms-1">value</span></span>`.
See `renderSummary()` in `src/pages/explore.js`.

## Callouts, status, tables

| Use | Classes |
|---|---|
| Caveat / warning | `<aside class="alert alert-warning">` (also `alert-info`, `alert-primary`, `alert-success`, `alert-danger`) |
| Status line with spinner | `<p class="status-line"><span class="spinner-border spinner-border-sm"></span> Running…</p>` |
| Progress | `<div class="progress progress-thin"><div class="progress-bar" style="width: 40%"></div></div>` |
| Table (DAEDALUS About style) | `<div class="mx-table-wrap"><table class="mx-table">` with `<caption>`, `<thead>`, `scope` on headers; `num` on numeric cells |
| Data table behind a chart | written by `renderTable()` in `src/charts.js` (`table.data`) |
| Loading placeholder | `skeleton` |
| Dialog | `<dialog class="dialog">` with `.dialog-header` (`<h2 class="modal-title">`, `btn-close`), `.dialog-body`, `.dialog-footer` |
| Text | `kicker` (small spaced capitals), `lead` (CoreUI: 1.25rem light), `text-muted`, `small`, `num` (tabular figures), `boldish` |

## Dark theme

`<html data-coreui-theme="dark">`. Pages set `data-theme`; `setupTheme()` in `src/common.js` keeps the two in step
and the rail's last item toggles it. The default is light whatever the system setting, so the site looks like
DAEDALUS unless asked. DAEDALUS has no dark theme, so its hard-coded light values (card and panel backgrounds, label
colour, Imperial blue as a text colour) have dark overrides in `tokens.css` and at the end of `base.css`. New CSS
should use tokens or `--cui-*` properties, not literal colours, and then needs nothing extra.

## The globe

`assets/story/globe.svg` (from `scripts/worldmap.mjs`) is drawn behind every page by `partials/footer.html`
(`.globe-backdrop`): fixed, 20% opacity, as DAEDALUS's results pages. Large screens only (from 992px, as DAEDALUS):
`setupHeader()` in `src/common.js` sets the `<use>` href there, so phones never fetch the file. `<body
data-globe="hero">` shows it at full strength until the page is scrolled 60px (the story's opening screen); put only
`.overlay` panels in that first screen. `data-globe="quiet"` is 10%, for long prose straight on the page. Its colours
are the custom properties `--globe-land`, `--globe-focus` and `--globe-border` (dark values in `base.css`).
