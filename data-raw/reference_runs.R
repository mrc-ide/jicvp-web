# Headless reproduction of one JICVP "Single Disease Analysis" run (shiny/R/source_script.R
# generate_model_data()), with timings, plus exports for the JS comparison.
#
# Usage (from the repo root; needs PREVAIL, dust2 and a jicvp checkout):
#   JICVP_DIR=/path/to/jicvp Rscript data-raw/reference_runs.R [ISO] [disease] [R0] [n_particles_ref]
# Defaults: PSE measles 15 200. tests/reference holds PSE measles 15, AFG diphtheria 4, GBR pertussis 12 and
# SDN measles 18 (only the params_*, r_exact_* and r_det_* files are committed; tests/validate.mjs uses them).
#
# Writes to tests/reference/<ISO>_<disease>_<R0>/ (OUT_DIR to override):
#   params_<scenario>.json   prepared model parameters (exactly what dust2 gets), flat column-major arrays
#   r_app10_<scenario>.json  the app's own run: 10 particles, daily new cases (all ages) per particle + app summary
#   r_ref_<scenario>.json    n_particles_ref particles: daily quantiles of new cases, cumulative cases, S, Reff
#   r_det_<scenario>.json    dust2 deterministic run (every draw replaced by its mean)
#   r_exact_<scenario>.json  4 particles + their initial RNG state (xoshiro256+ raw bytes), full trajectories of
#                            a few states, for a bit-for-bit comparison with JS
#   timings.json
suppressPackageStartupMessages({
  library(PREVAIL)
  library(dplyr)
  library(data.table)
})
args <- commandArgs(TRUE)
iso <- if (length(args) >= 1) args[[1]] else "PSE"
dis <- if (length(args) >= 2) args[[2]] else "measles"
r0 <- if (length(args) >= 3) as.numeric(args[[3]]) else 15
n_ref <- if (length(args) >= 4) as.integer(args[[4]]) else 200L

jicvp <- Sys.getenv("JICVP_DIR", "../jicvp")
out_dir <- file.path(Sys.getenv("OUT_DIR", "tests/reference"), paste(iso, dis, r0, sep = "_"))
dir.create(out_dir, recursive = TRUE, showWarnings = FALSE)

# The app reads shiny/data/PREVAIL_data/{params,starting_susceptibility}.rds (lists); the per-file copies
# in data/params/*_susceptibility.rds (misnamed: these are params) and data/starting_susceptibility/*.rds
# are the same objects.
param_use <- readRDS(file.path(jicvp, "data/params", sprintf("%s_%s_%s_susceptibility.rds", iso, dis, r0)))
susceptibility_use <- readRDS(file.path(jicvp, "data/starting_susceptibility", sprintf("%s_%s_%s.rds", iso, dis, r0)))

# A JICVP input table: Year 0..2, seed infections per year, "Vaccination coverage" column.
# NB the app's default table has seed = 0 everywhere (=> no cases at all); we seed 10 in year 0.
years <- 3
user_df <- data.frame(Year = 0:(years - 1), seed = c(10, 0, 0), Vaccination.coverage = rep(0, years))

scenarios <- list(
  no_change = user_df %>% mutate(relative_coverage = 1, introduced_cases = seed, R0 = r0,
                                  year = Year, time = Year * 365),
  change = user_df %>% mutate(relative_coverage = Vaccination.coverage, introduced_cases = seed, R0 = r0,
                               time = Year * 365, year = Year)
)

timings <- list()
tic <- function() proc.time()[["elapsed"]]

set.seed(1)  # prepare_future_data() samples the seeded ages with R's sample()
prepared <- list()
t0 <- tic()
for (nm in names(scenarios)) {
  prepared[[nm]] <- PREVAIL::prepare_future_data(params = param_use,
                                                 current_susceptibility = susceptibility_use,
                                                 future_events = scenarios[[nm]])
}
timings$prepare_future_data_2_scenarios_s <- tic() - t0

gen <- PREVAIL:::transmission_model()
model_par_names <- attr(PREVAIL:::transmission_model, "parameters")$name
model_par_rank <- attr(PREVAIL:::transmission_model, "parameters")$rank

# ---- export the prepared parameters as JSON (flat, column-major, arrays kept as arrays) ----
params_to_json <- function(p, path) {
  out <- list()
  for (k in seq_along(model_par_names)) {
    nm <- model_par_names[[k]]
    if (is.null(p[[nm]])) next
    v <- as.vector(p[[nm]])
    out[[nm]] <- if (model_par_rank[[k]] > 0) I(as.numeric(v)) else as.numeric(v)
  }
  jsonlite::write_json(out, path, auto_unbox = TRUE, digits = I(17))
  invisible(out)
}
for (nm in names(prepared)) params_to_json(prepared[[nm]], file.path(out_dir, sprintf("params_%s.json", nm)))

sim_len <- years * 365
times <- 0:sim_len

idx_new_case <- function(sys) sys$packing_state  # placeholder (not used)

daily_total <- function(y, sys, state = "new_case") {
  s <- dust2::dust_unpack_state(sys, y)[[state]]
  # s: [n_age, n_vacc, n_risk, n_particles, n_time] (or without particle dim when n = 1)
  d <- dim(s)
  if (length(d) == 5) apply(s, c(4, 5), sum) else matrix(apply(s, length(d), sum), nrow = 1)
}

qs <- c(0.025, 0.05, 0.25, 0.5, 0.75, 0.95, 0.975)
summarise_mat <- function(m) {  # m: particles x time
  q <- apply(m, 2, quantile, probs = qs, names = FALSE, type = 7)
  rownames(q) <- sprintf("q%04.1f", qs * 100)
  list(mean = colMeans(m), quantiles = lapply(seq_len(nrow(q)), function(i) q[i, ]) |> setNames(rownames(q)))
}

# the app's band: get_95CI(method = "normal") = mean +- 1.96 sd/sqrt(n) (a CI of the mean, not of the runs)
app_band <- function(m) {
  n <- nrow(m); mu <- colMeans(m); se <- apply(m, 2, sd) / sqrt(n); z <- qnorm(0.975)
  list(median = apply(m, 2, median), lo = pmax(mu - z * se, 0), hi = mu + z * se)
}

# ---- 1. the app's own call: run_model_unpack_results(no_runs = 10) for both scenarios ----
t0 <- tic()
app_runs <- list()
for (nm in names(prepared)) {
  app_runs[[nm]] <- PREVAIL::run_model_unpack_results(params = prepared[[nm]], simulation_length = sim_len,
                                                      no_runs = 10)
}
timings$app_run_model_unpack_results_2x10_s <- tic() - t0

for (nm in names(app_runs)) {
  x <- app_runs[[nm]][state == "new_case" & age == "All"]
  m <- as.matrix(dcast(x, run ~ time, value.var = "value")[, -1])
  jsonlite::write_json(list(scenario = nm, n_particles = nrow(m), time = times,
                            new_case_by_particle = lapply(seq_len(nrow(m)), function(i) m[i, ]),
                            app_summary = app_band(m), total_cases = rowSums(m)),
                       file.path(out_dir, sprintf("r_app10_%s.json", nm)), auto_unbox = TRUE, digits = 8)
}

# ---- 2. the model alone (no unpacking), 10 particles, to separate simulation from post-processing ----
t0 <- tic()
for (nm in names(prepared)) {
  sys <- dust2::dust_system_create(gen, prepared[[nm]], n_particles = 10)
  dust2::dust_system_set_state_initial(sys)
  y <- dust2::dust_system_simulate(sys, times)
}
timings$dust_simulate_only_2x10_s <- tic() - t0

# single particle, single thread: time per simulation
t0 <- tic()
for (rep in 1:5) {
  sys <- dust2::dust_system_create(gen, prepared[["change"]], n_particles = 1)
  dust2::dust_system_set_state_initial(sys)
  y <- dust2::dust_system_simulate(sys, times)
}
timings$dust_one_particle_one_sim_s <- (tic() - t0) / 5

# ---- 3. reference distribution: n_ref particles ----
for (nm in names(prepared)) {
  t0 <- tic()
  sys <- dust2::dust_system_create(gen, prepared[[nm]], n_particles = n_ref, seed = 42, n_threads = 1)
  dust2::dust_system_set_state_initial(sys)
  y <- dust2::dust_system_simulate(sys, times)
  timings[[sprintf("dust_%s_%d_particles_1thread_s", nm, n_ref)]] <- tic() - t0
  st <- dust2::dust_unpack_state(sys, y)
  nc <- apply(st$new_case, c(4, 5), sum)
  S_tot <- apply(st$S, c(4, 5), sum)
  # vaccinated share of the population (vacc stratum > 1), all compartments, as the app's "percent vaccinated"
  comp <- c("S", "E", "I", "R", "Is", "Rc")
  tot <- Reduce(`+`, lapply(comp, function(k) apply(st[[k]], c(4, 5), sum)))
  vac <- Reduce(`+`, lapply(comp, function(k) apply(st[[k]][, -1, , , , drop = FALSE], c(4, 5), sum)))
  cum <- t(apply(nc, 1, cumsum))
  jsonlite::write_json(list(scenario = nm, n_particles = n_ref, time = times,
                            new_case = summarise_mat(nc),
                            cum_new_case = summarise_mat(cum),
                            total_cases = sort(rowSums(nc)),
                            S_total = summarise_mat(S_tot),
                            prop_vaccinated = summarise_mat(vac / tot),
                            total_pop = summarise_mat(tot),
                            Reff = summarise_mat(matrix(st$Reff, nrow = n_ref))),
                       file.path(out_dir, sprintf("r_ref_%s.json", nm)), auto_unbox = TRUE, digits = 8)
}

# ---- 4. deterministic run ----
for (nm in names(prepared)) {
  sys <- dust2::dust_system_create(gen, prepared[[nm]], n_particles = 1, deterministic = TRUE)
  dust2::dust_system_set_state_initial(sys)
  y <- dust2::dust_system_simulate(sys, times)
  st <- dust2::dust_unpack_state(sys, y)
  sel <- c(seq(0, sim_len, by = 1))
  jsonlite::write_json(list(scenario = nm, time = times,
                            new_case = apply(st$new_case, 4, sum),
                            S_total = apply(st$S, 4, sum),
                            total_pop = st$total_pop,
                            Reff = st$Reff,
                            final_state = list(S = as.vector(st$S[, , , sim_len + 1]),
                                               R = as.vector(st$R[, , , sim_len + 1]))),
                       file.path(out_dir, sprintf("r_det_%s.json", nm)), auto_unbox = TRUE, digits = I(17))
}

# ---- 5. bit-for-bit material: 4 particles with known RNG state ----
for (nm in names(prepared)) {
  sys <- dust2::dust_system_create(gen, prepared[[nm]], n_particles = 4, seed = 2024)
  dust2::dust_system_set_state_initial(sys)
  rng <- dust2::dust_system_rng_state(sys)
  y <- dust2::dust_system_simulate(sys, times)
  st <- dust2::dust_unpack_state(sys, y)
  jsonlite::write_json(list(scenario = nm, n_particles = 4, time = times,
                            rng_state_hex = paste(as.character(rng), collapse = ""),
                            new_case = lapply(1:4, function(p) apply(st$new_case[, , , p, , drop = FALSE], 5, sum)),
                            S_total = lapply(1:4, function(p) apply(st$S[, , , p, , drop = FALSE], 5, sum)),
                            total_pop = lapply(1:4, function(p) st$total_pop[p, ]),
                            S_day1 = lapply(1:4, function(p) as.vector(st$S[, , , p, 2]))),
                       file.path(out_dir, sprintf("r_exact_%s.json", nm)), auto_unbox = TRUE, digits = I(17))
}

timings$R_version <- R.version.string
timings$dust2 <- as.character(packageVersion("dust2"))
timings$monty <- as.character(packageVersion("monty"))
timings$cpu <- tryCatch(system("lscpu | grep 'Model name' | sed 's/.*: *//'", intern = TRUE), error = function(e) NA)
jsonlite::write_json(timings, file.path(out_dir, "timings.json"), auto_unbox = TRUE, pretty = TRUE)
print(timings)
