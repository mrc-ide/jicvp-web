# Export everything the static site needs from PREVAIL and the JICVP Shiny app's precomputed inputs.
#
# Reads (read only):
#   JICVP_DIR    a checkout of jameel-institute/jicvp: data/params/<ISO>_<disease>_<R0>_susceptibility.rds (the
#                historical 1950-2025 PREVAIL parameter lists, misnamed) and data/starting_susceptibility/*.rds
#                (S0 and Rpop0 at the end of the historical run)
#   PREVAIL      the installed R package (prepare_future_data(), WHO/UN WPP datasets, disease parameters)
#
# Writes:
#   stores/prevail/formAssets/<ISO>__<disease>.json   Skadi form assets: every model parameter that does not depend on
#                                                     the user's scenario, in its "future" form (final birth/death
#                                                     rates, migration off, real CFRs). Validated by Skadi's builder.
#                                                     scripts/reconstruct.mjs then replaces the vaccine protection and
#                                                     waning arrays in them (see scripts/history.mjs).
#   stores/prevail/forms.json                         the Skadi form: country x disease
#   site/context/<ISO>.json                           display data: UN WPP population by age, WHO/UNICEF (WUENIC)
#                                                     coverage, WHO reported cases
#   site/meta.json                                    countries, diseases, R0 grids, parameter tables, provenance
#
# Starting immunity (site/inputs) is no longer taken from the Shiny JICVP's files: it comes from the site's own
# reconstruction. The whole pipeline, from the repo root:
#   JICVP_DIR=/path/to/jicvp Rscript data-raw/export_inputs.R        # this script
#   JICVP_DIR=/path/to/jicvp Rscript data-raw/export_history.R       # PREVAIL's historical parameter sets
#   Rscript data-raw/export_vaccination.R                            # raw coverage, SIA, schedule and case data
#   node scripts/reconstruct.mjs                                     # worlds -> site/inputs, corrected form assets
#   node scripts/precompute.mjs                                      # national results -> site/precomputed
suppressPackageStartupMessages({
  library(PREVAIL)
  library(dplyr)
})

jicvp <- Sys.getenv("JICVP_DIR", "../ref/jicvp")
stopifnot(dir.exists(file.path(jicvp, "data/params")))
root <- normalizePath(".")
stopifnot(file.exists(file.path(root, "stores/prevail/model.R")))

write_json <- function(x, path, digits = I(17)) {
  dir.create(dirname(path), showWarnings = FALSE, recursive = TRUE)
  jsonlite::write_json(x, path, auto_unbox = TRUE, digits = digits, pretty = TRUE, null = "null", na = "null")
}
flat <- function(x) as.numeric(as.vector(x))

countries <- c(
  AFG = "Afghanistan", BFA = "Burkina Faso", COD = "Democratic Republic of the Congo", GBR = "United Kingdom",
  GTM = "Guatemala", HTI = "Haiti", MMR = "Myanmar", PNG = "Papua New Guinea", PSE = "Palestine", SDN = "Sudan",
  SOM = "Somalia", TCD = "Chad", VEN = "Venezuela"
)
diseases <- list(
  measles = list(label = "Measles", R0_default = 15, vaccines = c("MCV1", "MCV2")),
  diphtheria = list(label = "Diphtheria", R0_default = 4, vaccines = c("DTPCV1", "DTPCV3")),
  pertussis = list(label = "Pertussis", R0_default = 12, vaccines = c("DTPCV1", "DTPCV3"))
)

files <- list.files(file.path(jicvp, "data/starting_susceptibility"), pattern = "\\.rds$")
key <- do.call(rbind, strsplit(sub("\\.rds$", "", files), "_"))
combos <- data.frame(iso = key[, 1], disease = key[, 2], R0 = as.numeric(key[, 3]))
stopifnot(setequal(unique(combos$iso), names(countries)), setequal(unique(combos$disease), names(diseases)))

gen_pars <- attr(PREVAIL:::transmission_model, "parameters")
rank_of <- setNames(gen_pars$rank, gen_pars$name)
scenario_pars <- c("S0", "Rpop0", "I0", "R0", "tt_R0", "no_R0_changes", "seeded", "tt_seeded", "no_seeded_changes",
                   "vaccination_coverage", "tt_vaccination_coverage", "no_vacc_changes")

r0_grid <- list()
for (cd in split(combos, paste(combos$iso, combos$disease))) {
  iso <- cd$iso[1]
  dis <- cd$disease[1]
  base <- NULL
  by_R0 <- list()
  vacc <- NULL
  w <- NULL
  for (r0 in sort(cd$R0)) {
    p <- readRDS(file.path(jicvp, "data/params", sprintf("%s_%s_%s_susceptibility.rds", iso, dis, r0)))
    s <- readRDS(file.path(jicvp, "data/starting_susceptibility", sprintf("%s_%s_%s.rds", iso, dis, r0)))
    ev <- data.frame(time = 0, relative_coverage = 1, R0 = r0, introduced_cases = 0)
    np <- PREVAIL::prepare_future_data(p, ev, s)
    b <- list()
    for (nm in setdiff(gen_pars$name, scenario_pars)) {
      if (is.null(np[[nm]])) next
      b[[nm]] <- if (rank_of[[nm]] > 0) I(flat(np[[nm]])) else flat(np[[nm]])
    }
    v <- flat(np$vaccination_coverage[, , , 1])
    final_pop <- p$population %>%
      as.data.frame() %>%
      dplyr::select(where(~ !all(. == 0))) %>%
      dplyr::pull(dplyr::last_col())
    ww <- final_pop / sum(final_pop)
    if (is.null(base)) {
      base <- b
      vacc <- v
      w <- ww
    } else {
      # within a country x disease only S0/Rpop0 (and R0) depend on R0; stop if that ever changes
      for (nm in names(b)) stopifnot(isTRUE(all.equal(unclass(b[[nm]]), unclass(base[[nm]]))))
      stopifnot(isTRUE(all.equal(v, vacc)), isTRUE(all.equal(ww, w)))
    }
    by_R0[[as.character(r0)]] <- list(S0 = I(flat(s$S0)), Rpop0 = I(flat(s$Rpop0)))
  }
  r0_grid[[dis]] <- sort(cd$R0)
  write_json(base, file.path(root, "stores/prevail/formAssets", sprintf("%s__%s.json", tolower(iso), dis)))
}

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
write_json(forms, file.path(root, "stores/prevail/forms.json"))

# display data per country
age_groups <- c(paste(seq(0, 75, 5), seq(4, 79, 5), sep = "-"), "80+")
wpp <- PREVAIL::UN_WPP_population_total
cov <- PREVAIL::WHO_vaccination_routine
cases <- PREVAIL::WHO_disease_reports
for (iso in names(countries)) {
  pw <- wpp[wpp$iso3 == iso, ]
  pw <- pw[pw$year == max(pw$year), ]
  single <- as.numeric(pw[1, paste0("x", 0:100)]) * 1000
  by_group <- c(sapply(0:15, function(g) sum(single[(5 * g + 1):(5 * g + 5)])), sum(single[81:101]))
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
    age_groups = I(age_groups), wpp_by_age = I(by_group),
    coverage = coverage, cases = reported
  ), file.path(root, "site/context", sprintf("%s.json", iso)), digits = I(6))
}

dp <- PREVAIL::disease_parameters
vp <- PREVAIL::vaccine_parameters
desc <- utils::packageDescription("PREVAIL")
meta <- list(
  countries = lapply(names(countries), function(i) list(iso = i, name = countries[[i]])),
  diseases = lapply(names(diseases), function(d) list(
    id = d, label = diseases[[d]]$label, R0_default = diseases[[d]]$R0_default, R0 = I(r0_grid[[d]]),
    vaccines = I(diseases[[d]]$vaccines)
  )),
  age_groups = I(age_groups),
  disease_parameters = dp,
  vaccine_parameters = vp,
  provenance = list(
    prevail_version = desc$Version,
    prevail_sha = Sys.getenv("PREVAIL_SHA", NA_character_),
    jicvp_sha = tryCatch(system2("git", c("-C", jicvp, "rev-parse", "HEAD"), stdout = TRUE), error = function(e) NA),
    exported = format(Sys.Date())
  )
)
write_json(meta, file.path(root, "site/meta.json"), digits = I(6))
cat(sprintf("exported %d country x disease inputs, %d countries\n", nrow(unique(combos[, 1:2])), length(countries)))
