# Export PREVAIL's historical (1950-2025) parameter sets, one per country x disease, so the historical reconstruction
# of immunity can be re-run with the same model in JavaScript (scripts/reconstruct.mjs) under different assumptions
# (transmission left on after 1980, true coverage below reported coverage, ...).
#
# Reads JICVP_DIR/data/params/<ISO>_<disease>_<R0>_susceptibility.rds (misnamed: these are the parameter lists made by
# PREVAIL::data_load_process_wrapper()). Within a country x disease only R0 and the randomly sampled ages of the seeded
# cases differ between the files (checked here), so one file is written per country x disease, from the default R0's.
# Writes data-raw/history/<ISO>_<disease>.json (flat column-major arrays, 15 significant digits; not committed).
#
#   JICVP_DIR=/path/to/jicvp Rscript data-raw/export_history.R
suppressPackageStartupMessages(library(PREVAIL))
jicvp <- Sys.getenv("JICVP_DIR", "../ref/jicvp")
out <- "data-raw/history"
dir.create(out, showWarnings = FALSE, recursive = TRUE)
gen_pars <- attr(PREVAIL:::transmission_model, "parameters")
rank_of <- setNames(gen_pars$rank, gen_pars$name)
flat <- function(x) as.numeric(as.vector(x))
files <- list.files(file.path(jicvp, "data/params"), pattern = "_susceptibility\\.rds$")
key <- do.call(rbind, strsplit(sub("_susceptibility\\.rds$", "", files), "_"))
combos <- data.frame(iso = key[, 1], disease = key[, 2], R0 = as.numeric(key[, 3]))
for (cd in split(combos, paste(combos$iso, combos$disease))) {
  iso <- cd$iso[1]
  dis <- cd$disease[1]
  load_one <- function(r0) {
    p <- readRDS(file.path(jicvp, "data/params", sprintf("%s_%s_%s_susceptibility.rds", iso, dis, r0)))
    # transmission runs at R0 from 1950 until the first WHO-reported case (1980 for most), then is switched off
    stopifnot(identical(as.numeric(p$R0), c(r0, 0)), p$tt_R0[1] == 0, length(p$tt_R0) == 2)
    p
  }
  p <- load_one(sort(cd$R0)[4]) # the default R0 is the middle of the grid
  ref <- p[setdiff(intersect(names(p), gen_pars$name), "R0")]
  for (r0 in sort(cd$R0)) {
    q <- load_one(r0)
    q <- q[names(ref)]
    # the ages of the seeded (WHO-reported) cases are sampled at random in each file; their totals must agree
    stopifnot(isTRUE(all.equal(q[names(q) != "seeded"], ref[names(ref) != "seeded"])),
              isTRUE(all.equal(apply(q$seeded, 4, sum), apply(ref$seeded, 4, sum))))
  }
  pars <- lapply(names(ref), function(nm) if (rank_of[[nm]] > 0) I(flat(ref[[nm]])) else flat(ref[[nm]]))
  names(pars) <- names(ref)
  jsonlite::write_json(list(
    iso = iso, disease = dis, R0 = I(sort(cd$R0)),
    year_start = as.integer(p$input_data$year_start), year_end = as.integer(p$input_data$year_end),
    transmission_off_day = as.numeric(p$tt_R0[2]),
    population_final = I(as.numeric(p$population[, max(which(colSums(p$population) > 0))])),
    params = pars
  ), file.path(out, sprintf("%s_%s.json", iso, dis)), auto_unbox = TRUE, digits = I(15))
}
cat(sprintf("wrote %d historical parameter sets to %s\n", length(unique(paste(combos$iso, combos$disease))), out))
