# Export the raw vaccination data the site's own reconstruction (scripts/reconstruct.mjs) needs, per country, from
# the datasets PREVAIL ships (no processing beyond selecting rows):
#   routine   WHO/UNICEF (WUENIC) coverage by year for MCV1, MCV2, DTPCV1, DTPCV3
#   pre1980   PREVAIL::vaccination_pre1980 for the country's WHO region and income group: introduction year and
#             starting coverage, per disease (used to ramp coverage up before the WUENIC series starts)
#   sia       supplementary immunisation activities (VIMC, Shattock et al. 2024): year, single-year age, coverage
#   schedule  age (years) at which each routine dose is scheduled, latest schedule year (WHO)
#   cases     WHO-reported cases by year (used as yearly importations)
# Writes data-raw/vaccination/<ISO>.json.
#
#   Rscript data-raw/export_vaccination.R
suppressPackageStartupMessages(library(PREVAIL))
out <- "data-raw/vaccination"
dir.create(out, showWarnings = FALSE, recursive = TRUE)
isos <- c("AFG", "BFA", "COD", "GBR", "GTM", "HTI", "MMR", "PNG", "PSE", "SDN", "SOM", "TCD", "VEN")
cov <- PREVAIL::WHO_vaccination_routine
sia <- as.data.frame(PREVAIL::VIMC_vaccination_sia)
pre <- as.data.frame(PREVAIL::vaccination_pre1980)
sch <- as.data.frame(PREVAIL::WHO_vaccination_schedule)
cases <- PREVAIL::WHO_disease_reports
age_years <- function(x) {
  n <- suppressWarnings(as.numeric(gsub("[^0-9.]", "", x)))
  ifelse(grepl("^Y", x), n, ifelse(grepl("^M", x), n / 12, ifelse(grepl("^W", x), n / 52, ifelse(grepl("^D", x), n / 365, NA))))
}
short_income <- function(x) paste0(paste0(substr(unlist(strsplit(x, " |-")), 1, 1), collapse = ""), "C")
pre$income_short <- vapply(pre$income_group, short_income, "")
for (iso in isos) {
  cv <- cov[cov$iso3 == iso & cov$coverage_category == "WUENIC" & cov$vaccine %in% c("MCV1", "MCV2", "DTPCV1", "DTPCV3") & !is.na(cov$coverage), ]
  routine <- lapply(split(cv, cv$vaccine), function(x) { x <- x[order(x$year), ]; list(year = I(as.integer(x$year)), coverage = I(x$coverage / 100)) })
  region <- paste0(PREVAIL:::get_WHO_region(iso), "O")
  income <- as.character(PREVAIL:::get_income_group(iso))
  p <- pre[pre$who_region == region & pre$income_short == income, ]
  pre1980 <- lapply(split(p, tolower(p$disease)), function(x) list(introduction_year = as.integer(x$introduction_year[1]), starting_coverage = x$starting_coverage_percent[1] / 100))
  s <- sia[sia$area == iso & sia$disease %in% c("measles", "dip", "per") & !is.na(sia$coverage), ]
  s$disease <- c(measles = "measles", dip = "diphtheria", per = "pertussis")[s$disease]
  sias <- lapply(split(s, s$disease), function(x) { x <- x[order(x$year, x$age), ]; list(year = I(as.integer(x$year)), age = I(as.integer(x$age)), coverage = I(x$coverage)) })
  sc <- sch[sch$iso3 == iso & !is.na(sch$age_administered) & !grepl("ADULTS|CATCHUP", sch$target_pop, ignore.case = TRUE), ]
  sc$age <- age_years(sc$age_administered)
  sc <- sc[!is.na(sc$age) & sc$year == max(sc$year), ]
  pick <- function(pattern, round) { v <- sc$age[grepl(pattern, sc$vaccine_description, ignore.case = TRUE) & sc$schedulerounds == round]; if (length(v)) min(v) else NA }
  schedule <- list(MCV1 = pick("measles", 1), MCV2 = pick("measles", 2), DTP1 = pick("diphtheria|DTP|DTaP|DTwP", 1), DTP3 = pick("diphtheria|DTP|DTaP|DTwP", 3))
  cs <- cases[cases$iso3 == iso & cases$disease_short %in% c("measles", "diphtheria", "pertussis"), ]
  reported <- lapply(split(cs, cs$disease_short), function(x) { x <- x[order(x$year), ]; list(year = I(as.integer(x$year)), cases = I(x$cases)) })
  jsonlite::write_json(list(iso = iso, who_region = region, income_group = income, routine = routine, pre1980 = pre1980, sia = sias, schedule = schedule, cases = reported),
                       file.path(out, paste0(iso, ".json")), auto_unbox = TRUE, digits = I(6), pretty = TRUE, na = "null")
}
cat("wrote", length(isos), "files to", out, "\n")
