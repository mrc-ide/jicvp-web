# Validation references: runs the site's own model parameters through PREVAIL in R (dust2), so that
# tests/validate.mjs and tests/validate_wasm.mjs can check the browser model draw for draw.
#
# data-raw/reference_params.mjs first writes, for each case in tests/reference/<ISO>_<disease>_w<world>/, the exact
# parameters the site's engine passes to the model (src/engine.js buildParams, for one fitted world and two
# scenarios; some cases with every R0 scaled by a factor, the folder name ending _r0x<factor>). This script runs those
# same parameters with PREVAIL's model, PREVAIL:::transmission_model(), and writes:
#   r_exact_<scenario>.json  4 particles + their initial random number generator state (xoshiro256+ raw bytes), and
#                            daily new infections, total S and total population per particle, for a bit-for-bit
#                            comparison
#   r_det_<scenario>.json    dust2's deterministic run (every draw replaced by its expectation)
#   r_info.json              the versions used
#
# Usage, from the repo root, with PREVAIL (0.6.7), dust2 and jsonlite installed:
#   node data-raw/reference_params.mjs && Rscript data-raw/reference_runs.R
suppressPackageStartupMessages(library(PREVAIL))

ref_root <- Sys.getenv("REF_DIR", "tests/reference")
gen <- PREVAIL:::transmission_model()
pars <- attr(PREVAIL:::transmission_model, "parameters")

# The JSON holds every array flat, column-major. dust2 needs them with their dimensions, which are the model's own
# dim() statements, evaluated with the scalar parameters
model_src <- readLines(system.file("odin", "transmission_model.R", package = "PREVAIL"))
dim_lines <- regmatches(model_src, regexec("^dim\\(([A-Za-z0-9_]+)\\)\\s*<-\\s*(.+?)\\s*(#.*)?$", model_src))
dims <- list()
for (m in dim_lines) if (length(m)) dims[[m[2]]] <- m[3]

read_params <- function(path) {
  p <- jsonlite::read_json(path, simplifyVector = TRUE)
  p <- p[intersect(names(p), pars$name)]
  scalars <- p[pars$name[pars$rank == 0 & pars$name %in% names(p)]]
  for (nm in pars$name[pars$rank > 1 & pars$name %in% names(p)]) {
    d <- eval(parse(text = dims[[nm]]), scalars)
    if (prod(d) != length(p[[nm]])) stop(sprintf("%s: %d values for dimensions %s", nm, length(p[[nm]]), paste(d, collapse = " x ")))
    p[[nm]] <- array(p[[nm]], d)
  }
  p
}

# REF_ONLY: a pattern; only the cases whose folder name matches it are run (to add cases without redoing the others)
only <- Sys.getenv("REF_ONLY", "")
for (case in list.dirs(ref_root, recursive = FALSE)) {
  if (nzchar(only) && !grepl(only, basename(case))) next
  info <- jsonlite::read_json(file.path(case, "case.json"))
  times <- 0:(365 * info$years)
  for (sc in c("no_change", "change")) {
    p <- read_params(file.path(case, sprintf("params_%s.json", sc)))

    # bit-for-bit material: 4 particles with a known random number generator state
    sys <- dust2::dust_system_create(gen, p, n_particles = 4, seed = 2024)
    dust2::dust_system_set_state_initial(sys)
    rng <- dust2::dust_system_rng_state(sys)
    y <- dust2::dust_system_simulate(sys, times)
    st <- dust2::dust_unpack_state(sys, y)
    jsonlite::write_json(list(scenario = sc, n_particles = 4, time = times,
                              rng_state_hex = paste(as.character(rng), collapse = ""),
                              new_case = lapply(1:4, function(i) apply(st$new_case[, , , i, , drop = FALSE], 5, sum)),
                              S_total = lapply(1:4, function(i) apply(st$S[, , , i, , drop = FALSE], 5, sum)),
                              total_pop = lapply(1:4, function(i) st$total_pop[i, ])),
                         file.path(case, sprintf("r_exact_%s.json", sc)), auto_unbox = TRUE, digits = I(17))

    # deterministic run
    sys <- dust2::dust_system_create(gen, p, n_particles = 1, deterministic = TRUE)
    dust2::dust_system_set_state_initial(sys)
    y <- dust2::dust_system_simulate(sys, times)
    st <- dust2::dust_unpack_state(sys, y)
    jsonlite::write_json(list(scenario = sc, time = times,
                              new_case = apply(st$new_case, 4, sum),
                              S_total = apply(st$S, 4, sum),
                              total_pop = st$total_pop),
                         file.path(case, sprintf("r_det_%s.json", sc)), auto_unbox = TRUE, digits = I(17))
    cat(sprintf("%s %s: %s infections over %d days (deterministic), per particle %s\n", basename(case), sc,
                format(sum(apply(st$new_case, 4, sum)[-1]), digits = 6), max(times),
                paste(sapply(1:4, function(i) sum(jsonlite::read_json(file.path(case, sprintf("r_exact_%s.json", sc)))$new_case[[i]][-1] |> unlist())), collapse = " ")))
  }
  jsonlite::write_json(list(PREVAIL = as.character(packageVersion("PREVAIL")), dust2 = as.character(packageVersion("dust2")),
                            monty = as.character(packageVersion("monty")), R = R.version.string),
                       file.path(case, "r_info.json"), auto_unbox = TRUE, pretty = TRUE)
}
