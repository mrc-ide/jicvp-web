# Export the display data and the site's list of settings from PREVAIL (the installed R package, read only).
#
# Writes:
#   stores/prevail/forms.json   the Skadi form: country x disease
#   site/context/<ISO>.json     display data: UN WPP population, WHO/UNICEF (WUENIC) coverage, WHO reported cases
#   site/meta.json              countries, diseases, PREVAIL's disease and vaccine parameter tables, provenance
#
# The model inputs themselves (site/inputs/<ISO>_<disease>.json and stores/prevail/formAssets/<iso>__<disease>.json)
# are written by PREVAIL::write_jicvp_inputs() and PREVAIL::write_jicvp_form_asset() from the calibration, not here.
#
# From the repo root, with the PREVAIL version the inputs were written with:
#   PREVAIL_SHA=<commit> Rscript data-raw/export_meta.R
suppressPackageStartupMessages(library(PREVAIL))

root <- normalizePath(".")
stopifnot(file.exists(file.path(root, "stores/prevail/model.R")))

write_json <- function(x, path, digits = I(6)) {
  dir.create(dirname(path), showWarnings = FALSE, recursive = TRUE)
  jsonlite::write_json(x, path, auto_unbox = TRUE, digits = digits, pretty = TRUE, null = "null", na = "null")
}

countries <- c(
  AFG = "Afghanistan", BFA = "Burkina Faso", COD = "Democratic Republic of the Congo", GBR = "United Kingdom",
  GTM = "Guatemala", HTI = "Haiti", MMR = "Myanmar", PNG = "Papua New Guinea", PSE = "Palestine", SDN = "Sudan",
  SOM = "Somalia", TCD = "Chad", VEN = "Venezuela"
)
diseases <- list(
  measles = list(label = "Measles", vaccines = c("MCV1", "MCV2")),
  diphtheria = list(label = "Diphtheria", vaccines = c("DTPCV1", "DTPCV3")),
  pertussis = list(label = "Pertussis", vaccines = c("DTPCV1", "DTPCV3"))
)

# Skadi form: one field per dimension that indexes a parameter set; option ids are lower case
forms <- list(list(
  id = "setting",
  fields = list(
    list(label = "Country", default = "pse",
         options = lapply(names(countries), function(i) list(id = tolower(i), label = countries[[i]]))),
    list(label = "Disease", default = "measles",
         options = lapply(names(diseases), function(d) list(id = d, label = diseases[[d]]$label)))
  )
))
write_json(forms, file.path(root, "stores/prevail/forms.json"), digits = I(17))

# display data per country: total population, coverage and reported cases by year
wpp <- PREVAIL::UN_WPP_population_total
cov <- PREVAIL::WHO_vaccination_routine
cases <- PREVAIL::WHO_disease_reports
for (iso in names(countries)) {
  pw <- wpp[wpp$iso3 == iso, ]
  pw <- pw[pw$year == max(pw$year), ]
  single <- as.numeric(pw[1, paste0("x", 0:100)]) * 1000
  cv <- cov[cov$iso3 == iso & cov$coverage_category == "WUENIC" & cov$vaccine %in% c("MCV1", "MCV2", "DTPCV1", "DTPCV3"), ]
  coverage <- lapply(split(cv, cv$vaccine), function(x) {
    x <- x[order(x$year), ]
    list(year = I(as.integer(x$year)), coverage = I(x$coverage))
  })
  cs <- cases[cases$iso3 == iso & cases$disease_short %in% names(diseases), ]
  reported <- lapply(split(cs, cs$disease_short), function(x) {
    x <- x[order(x$year), ]
    list(year = I(as.integer(x$year)), cases = I(x$cases))
  })
  write_json(list(
    iso = iso, name = countries[[iso]],
    wpp_year = as.integer(pw$year[1]), wpp_total = sum(single),
    coverage = coverage, cases = reported
  ), file.path(root, "site/context", sprintf("%s.json", iso)))
}

# the site's settings, PREVAIL's parameter tables, and the one place the pages read PREVAIL's version from
desc <- utils::packageDescription("PREVAIL")
meta <- list(
  countries = lapply(names(countries), function(i) list(iso = i, name = countries[[i]])),
  diseases = lapply(names(diseases), function(d) list(id = d, label = diseases[[d]]$label, vaccines = I(diseases[[d]]$vaccines))),
  disease_parameters = PREVAIL::disease_parameters,
  vaccine_parameters = PREVAIL::vaccine_parameters,
  provenance = list(
    prevail_version = desc$Version,
    prevail_sha = Sys.getenv("PREVAIL_SHA", NA_character_),
    # the earlier planner (the R Shiny JICVP) that Tables 1 to 3 and Table 12 of the methods page compare against
    jicvp_sha = "1b12052e87bac1107f73e812ff97dd12ac8921e1",
    exported = format(Sys.Date())
  )
)
write_json(meta, file.path(root, "site/meta.json"))
