# Notes for PREVAIL from building this site

Things found in PREVAIL 0.1.0 (jameel-institute/PREVAIL @ 89434e3) and in the inputs the Shiny JICVP shipped
(jameel-institute/jicvp @ 1b12052) while rebuilding JICVP as a static site. The model equations are used unchanged.
Items 1-6 are worked round here by rebuilding the *inputs* (`scripts/history.mjs`, `scripts/reconstruct.mjs`); they
should be fixed in PREVAIL's data pipeline. Each has been checked by running the code; the choices made to work round
them are judgement calls, listed in the full review.

**The full, readable version is [docs/prevail-review.html](docs/prevail-review.html)**
(https://mrc-ide.github.io/jicvp-web/docs/prevail-review.html): every item explained without needing the code, with
before/after starting immunity for all 13 settings, what the site assumes instead, and a fix order. This file is the
short technical list.

The symptom: the shipped inputs gave an effective reproduction number at the start of 2.4 to 8 for measles in every
setting (United Kingdom 8.0, with 34% of people susceptible), about 3 for diphtheria and about 10 for pertussis, so
any introduction gave a very large epidemic within weeks whatever happened to vaccination. With the inputs rebuilt
the UK comes out at 0.95 (0.62 to 1.09), which overlaps UKHSA's 2023 risk assessment for England (0.45 to 0.90
across England; 0.48 to 0.83 outside London, 0.92 to 1.6 in London) with its middle a little higher.

## Inputs

1. **Reported cases are taken as all infections (100% reporting): a deliberate assumption, not a bug, but it
   decides the answer.** Transmission is switched off at the first WHO-reported case. `param_packager`/`data_load_process_wrapper` give
   `R0 = c(R0, 0)` with `tt_R0 = c(0, <day of first reported case>)` (1980 for most settings), and from then on the
   only infections are the *reported* cases, seeded once a year. Cohorts born since have no infection-derived
   immunity beyond those cases (e.g. Sudan: 2,000 a year seeded against a few hundred thousand a year needed to hold
   the susceptible share where it is). One setting shows what happens otherwise: for Palestine diphtheria there are
   no reported cases, `tt_R0` is `c(0, NA)`, transmission never switches off, and it is the one setting whose
   starting R was about 1. Here: transmission is on in years with at least 2 reported cases per million people (and
   before reporting starts), off otherwise; always on for pertussis (`TRANSMISSION`, `transmissionYears()`).

2. **Coverage is converted to a daily probability as if children spent exactly five years in an age group.**
   `aggregate_inputs()` uses `1 - (1 - c)^(1/365)` per single year of age, then spreads it over the 5-year group, so the inputs have `h = -log(1 - c) / (5 * 365)` (e.g. Sudan measles 2023: 0.0009 for 81%). The model ages people
   out of a group at a constant rate `a = 1/(5 * 365)`, so the share vaccinated on leaving it is `h / (h + a)`: 62%
   for 81%, 70% for 90%, and at most about 82% however high coverage is. Here: `h = a c / (1 - c)`.

3. **Doses are given at the wrong ages.** `filter_vaccine_schedule()` works out `age_years` inside `mutate()` without
   `rowwise()`, so `median(as.numeric(gsub(..., unlist(strsplit(age_administered, "-")))))` is the median over the
   whole column: every dose in a country's schedule gets the same number, read as years, months, weeks or days
   according to that row's unit letter. For the United Kingdom the number is 14, so MMR1 ("Y1") is given at 14 years
   (it ends up in the 20-24 age group of the shipped array), MMR2 ("M40") at 14 months and the DTP doses at 14
   weeks. No child under 20 gets a first measles dose in any year, and 0 to 19 year olds are about 100% susceptible
   in the shipped starting state. Settings whose doses are all in months happen to come out in the 0-4 group. Here:
   first doses are given in the 0-4 group, the second measles dose in the group of its scheduled age.

4. **DTP dose 2 has a rate of zero everywhere**, because WUENIC reports DTP1 and DTP3 only and the array is indexed by
   the stratum people leave (`targets <- (2 * dose_order - 2):(2 * dose_order - 1)`): dose 1 moves people out of
   stratum 1, dose 3's rate sits on the dose-2 strata, and nothing moves anyone out of the dose-1 strata. Nobody gets
   beyond one dose. Here: dose 2 coverage is taken as the mean of DTP1 and DTP3. A fourth-dose rate (strata 6-7)
   exists in some arrays but the model never vaccinates out of the top two strata.

5. **Vaccine protection is assigned to the wrong strata** (`case_vaccine_to_param()`, the
   `age_vaccination_beta_modifier` block):
   * short- and long-term values are swapped: `short_term_protection` goes to the even stratum and
     `long_term_protection` to the odd one, but the model vaccinates into odd strata and wanes into even ones;
   * the row is chosen by `abs(j - dose)` with `j` the *stratum* index, so for measles both doses get the dose-2 row
     and the dose-1 values are never used; for diphtheria (rows "1" and "6") strata 4 and 6 get row 6; for pertussis
     (rows "3" and "5") stratum 4 is equidistant, both rows are returned and their values are added, giving a
     "protection" of 1.75 (so `1 - modifier` is negative there);
   * `short_term_waning` and `long_term_waning` are the same for every stratum (the longest among the doses).

   Here (`vaccineArrays()`): dose d's short-term stratum is `2d + 1` (1-based) and long-term `2d`; the last dose
   uses the table's second row and earlier doses the first. What the two rows of the DTP tables are meant to be
   (which doses) is not clear from the data.

6. **Measles vaccine waning.** The table has one-dose protection going from 93% to 85% after 15 years and to nothing
   after a further 25 (two doses: 97% to 90% after 25 years, then back to dose 1 after 75). It never mattered while
   transmission was off. With transmission on it makes measles endemic among adults in the UK at hundreds of
   thousands of infections a year. Here measles vaccine protection does not wane (`VACCINE_WANES`); estimates for
   England are about 0.04% a year (Robert et al., Lancet Public Health 2024).

7. **No births in the last year.** The historical parameter sets have zero `crude_birth`, `crude_death`,
   `repro_weight` and migration for 2024 and 2025 (UN WPP ends in 2023), so a history run to the start of 2025 has a
   year with no births: the 0-4 group ends up about a fifth too small and over-vaccinated, and R at the start is too
   low (UK 0.86 instead of 0.95). Here the last year with data is carried forward. Also, `population` is in
   thousands while the state is in people: fine, but easy to trip on.

8. **SIA data are thin** for these settings (e.g. Afghanistan measles: five years, coverage up to 9% except 1994),
   and Haiti's and others' follow-up campaigns, which is how the Americas eliminated measles, look under-represented.
   That matters most where routine coverage is low and transmission has been interrupted (Haiti, PNG).

## Model

9. **Reff is not a reproduction number.** `update(Reff) <- sum(ngm) / n_age` is the unweighted mean over age groups
   of `sum_j,k,l S * beta * D * C[i, j] / N_i`, i.e. of each age group's susceptibility-weighted row sum. It reads
   about 0.5 in a population where measles is endemic. The site uses the dominant eigenvalue of
   `M[i][j] = R0 e_i C[i, j]`, `e_i = sum_v S[i, v] (1 - m_v)^2 / N_i` (`src/reff.js`). The block is also the most
   expensive equation in the model (17 x 17 x n_vacc products every step) and could be dropped from `update()`.
   **Fixed upstream:** PREVAIL 0.6.7 has no `Reff` output, and `effective_reproduction_number()` in R computes the
   dominant eigenvalue. `src/reff.js` is now a port of that function, maternal protection included.

10. **Fractions of a person never recover.** Ageing moves `X * aging_rate` (not a draw), so compartments are
    non-integer, and every flow is `Binomial(X, p)` with `X` rounded by monty. A fraction below 0.5 left in E or I
    by ageing rounds to zero, never incubates or recovers, and keeps contributing to the force of infection.
    Infection therefore never goes extinct, which matters for small populations and for whether an outbreak needs a
    new introduction. Ageing as a binomial draw (or carrying whole people) would fix it.

11. **The force of infection divides by the susceptible's own age-group size** (`lambda_raw[i] = sum_j C[i, j]
    I_j / N_i`), not the infectious group's. With the doubly stochastic contact matrix R0 is still R0 in a fully
    susceptible population, but age groups of different sizes do not behave as in the usual frequency-dependent form.

12. **Waning of S differs from the other compartments**: long-term dose 2 goes to short-term dose 1 for S, but any
    long-term stratum goes straight to unvaccinated for E, I, R, Is and Rc.

13. **No booster doses.** With three DTP doses and the table's waning, 35-55% of adults are susceptible to
    diphtheria infection everywhere, including the UK, so at R0 of 3 or 4 the model lets it spread where disease is
    not seen. The site marks diphtheria and pertussis as experimental.

14. `prepare_future_data()`: with introductions in more than one year the year's seeds are placed in the wrong
    slice of `seeded` and applied every day for a year (seeds of 10, 0, 10 give 3,660 introductions, not 20).

15. `src/` in the repository has Windows `.o` and `.dll` files, which break `R CMD INSTALL` on Linux.

## Shiny app (for the record; all moot on this site)

The "Vaccination coverage (%)" column was used as a multiplier (50 meant 50 times); the default run seeded nothing
and showed zero cases; the band was a confidence interval of the mean of 10 runs drawn round the median; the
comparison tab's text and code disagreed (10 runs and 10 seeds against 5 and 1) and its "susceptibility" was a
weighted mean of per-age shares; "Population size" did not reach the model.
