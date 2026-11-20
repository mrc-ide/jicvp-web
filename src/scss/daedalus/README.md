# DAEDALUS Explore's stylesheet

These four files are copied, unmodified, from the Jameel Institute's DAEDALUS Explore web app:

| File | Source |
|---|---|
| `_variables.scss` | `assets/scss/_variables.scss`: Imperial and Jameel Institute brand colours, CoreUI variable overrides |
| `_theme.scss` | `assets/scss/_theme.scss`: page background, wrapper, header and sidebar sizes, form labels, button and select radii |
| `_custom.scss` | `assets/scss/_custom.scss`: card background, `.btn-scenario-header`, `.boldish`, help icon, vue-select rules |
| `fonts.scss` | `assets/scss/fonts.scss`: Imperial Sans `@font-face` rules and which elements use which face |

Repository: <https://github.com/jameel-institute/daedalus-web-app> (MIT licence), commit
`266e1be8bada6ad13bf0ebd94e65c271f2011215` (8 June 2026). Its `package-lock.json` pins `@coreui/coreui` 5.2.0,
`@coreui/icons` 3.0.1 and `sass` 1.82.0; this repository pins the same versions so the compiled CSS matches.

Do not edit these files. To update, copy the four files again from a newer commit, change the commit above, and
check `../jicvp/_daedalus-components.scss` against the Vue components it was ported from.

How they are used:

* `../theme.scss` is this site's version of DAEDALUS's `assets/scss/main.scss`: variables, CoreUI, theme, custom,
  then `fonts.scss`. CoreUI is imported partial by partial so unused components can be left out
  (`../jicvp/_coreui-trim.scss` also drops unused button colours and utility variants; no value is changed).
* `../jicvp/_daedalus-components.scss` holds the DAEDALUS styles that live in its Vue single-file components rather
  than in `assets/scss` (layout, header, sidebar, the form panel, parameter form, results cards), ported rule for rule.
* `scripts/theme.mjs` compiles `../theme.scss`. `fonts.scss` points at `/fonts/<name>.ttf` and `.woff2`; after
  compiling, the script repoints each `@font-face` at `assets/fonts/<name>.woff2` (the same woff2 files as DAEDALUS's
  `public/fonts`) and adds `font-display: swap`. Nothing else is changed.
* The `.vue-select` rules in `_custom.scss` and a few others match nothing on this site; they are kept so the files
  stay identical to the source.

JICVP's own styles are plain CSS in `src/css` (see its README), on top of the compiled theme.
