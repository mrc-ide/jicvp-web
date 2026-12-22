// Long-format CSV of everything a country brief shows (and the runs behind it), one row per number.
// A "large outbreak" is more than 1% of people infected within 12 months; the 0.1% rows are the same for 1 in 1,000.
// "value" is the middle run (median) where a range is given, otherwise the value itself; lower_95 / upper_95 are the
// 2.5% and 97.5% points across runs and lower_50 / upper_50 the quartiles, where the precomputed results carry them.
import { ageLabels } from "../ages.js";

export const CSV_HEADER = ["iso", "country", "disease", "section", "scenario", "measure", "time_or_group", "unit", "value", "lower_95", "upper_95", "lower_50", "upper_50"];

const q = (x) => (x ? [x.med, x.lo, x.hi, x.q1 ?? "", x.q3 ?? ""] : ["", "", "", "", ""]);
const one = (v) => [v ?? "", "", "", "", ""];
const SCENARIOS = ["keep", "half", "stop"];

/** B: { sens (measles groups), among (measles across settings) } from src/briefs/derive.js */
export function briefRows(data, recon, ctx, B) {
  const rows = [];
  for (const [id, d] of Object.entries(data.diseases)) {
    const rs = recon?.settings?.[`${data.iso}_${id}`];
    // the model's age groups as they are: single years under five, then five-year groups
    const AGE = ageLabels(d.ages);
    const add = (section, scenario, measure, time, unit, vals) => rows.push([data.iso, data.name, id, section, scenario, measure, time, unit, ...vals]);
    // ---- today
    add("today", "", "model_population", "", "people", one(d.population));
    d.coverage.forEach((c, i) => add("today", "", `routine_coverage_dose_${i + 1}`, String(d.coverage_year), "proportion", one(c)));
    add("today", "", "R0_across_fitted_runs", "", "", q(d.R0));
    add("today", "", "reproduction_number", "start", "ratio", q(d.now.reff));
    add("today", "", "share_of_runs_with_R_above_1", "start", "proportion", one(d.now.pReffAbove1));
    add("today", "", "effective_susceptibility", "start", "proportion", q(d.now.susc));
    add("today", "", "people_infected", "start", "people", q(d.now.infected));
    if (rs) {
      add("today", "", "circulating_now", "", "true/false", one(rs.circulating_now));
      add("today", "", "last_year_circulating", "", "year", one(rs.last_circulating));
    }
    if (d.now.infections_per_year) add("today", "", "modelled_infections_per_year_last_10_years", "", "infections", q(d.now.infections_per_year));
    add("today", "", "reported_cases_per_year_last_10_years", "", "cases", one(d.now.reported_per_year));
    if (d.now.implied_reporting) add("today", "", "implied_share_of_infections_reported", "", "proportion", q(d.now.implied_reporting));
    d.now.profile.forEach((r, i) => {
      for (const k of ["unvaccinated", "breakthrough", "vaccine", "infection", "eff_susc"]) add("immunity_by_age", "", { unvaccinated: "unvaccinated_and_susceptible", breakthrough: "vaccinated_but_still_susceptible", vaccine: "protected_by_vaccination_only", infection: "immune_after_infection", eff_susc: "effectively_susceptible" }[k], AGE[i], "proportion of age group", one(r[k]));
      add("immunity_by_age", "", "population", AGE[i], "people", one(r.population));
    });
    // ---- scenarios
    for (const s of SCENARIOS) {
      const S = d.scenarios[s];
      add("scenario", s, "infections", `years 1-${data.years}`, "infections", q(S.total));
      add("scenario", s, "infections_per_100k", `years 1-${data.years}`, "per 100,000", q(S.per100k));
      add("scenario", s, "infections_under5", `years 1-${data.years}`, "infections", q(S.under5));
      add("scenario", s, "peak_weekly_infections", "", "infections per week", q(S.peak));
      S.p100.byYear.forEach((p, y) => add("outbreak", s, "share_of_runs_with_more_than_1pct_infected_within_12_months", `within ${y + 1} y`, "proportion", one(p)));
      S.p1k.byYear.forEach((p, y) => add("outbreak", s, "share_of_runs_with_more_than_0.1pct_infected_within_12_months", `within ${y + 1} y`, "proportion", one(p)));
      S.p100.monthly.forEach((p, m) => add("outbreak_monthly", s, "share_of_runs_with_more_than_1pct_infected_within_12_months", `by month ${m}`, "proportion", one(p)));
      const f = S.first.p100;
      add("outbreak", s, "share_of_runs_with_a_large_outbreak", `within ${data.years} y`, "proportion", one(f.share));
      if (f.share > 0) add("outbreak", s, "day_large_outbreak_first_reached", "runs that have one", "days", [f.med, f.lo, f.hi, "", ""]);
      S.byYear.forEach((y, i) => add("scenario_by_year", s, "infections", `year ${i + 1}`, "infections", q(y)));
      S.byAge.forEach((a, i) => add("scenario_by_age", s, "infections", AGE[i], "infections", q(a)));
      S.inc.med.forEach((v, w) => add("weekly", s, "new_infections", `week ${w + 1}`, "infections", [v, S.inc.lo[w], S.inc.hi[w], S.inc.q1?.[w] ?? "", S.inc.q3?.[w] ?? ""]));
      S.incU5.med.forEach((v, w) => add("weekly", s, "new_infections_under5", `week ${w + 1}`, "infections", [v, S.incU5.lo[w], S.incU5.hi[w], "", ""]));
      for (const [k, name, unit] of [["reff", "reproduction_number", "ratio"], ["susc", "effective_susceptibility", "proportion"], ["vacc", "vaccinated_share", "proportion"]]) {
        S[k].med.forEach((v, i) => add("every_4_weeks", s, name, `day ${28 * i}`, unit, [v, S[k].lo[i], S[k].hi[i], "", ""]));
      }
    }
    // ---- differences within runs
    for (const [k, c] of Object.entries(d.contrasts)) {
      add("contrast", k, "difference_infections", `years 1-${data.years}`, "infections", q(c.total));
      add("contrast", k, "difference_infections_under5", `years 1-${data.years}`, "infections", q(c.under5));
      add("contrast", k, "difference_infections_per_100k", `years 1-${data.years}`, "per 100,000", q(c.per100k));
      add("contrast", k, "share_of_runs_with_more_infections", "", "proportion", one(c.pMore));
      c.byYear.forEach((y, i) => add("contrast_by_year", k, "difference_infections", `year ${i + 1}`, "infections", q(y)));
      c.byAge.forEach((a, i) => add("contrast_by_age", k, "difference_infections", AGE[i], "infections", q(a)));
    }
    // ---- the runs themselves
    d.runs.R0.forEach((v, i) => {
      const t = `run ${i + 1}`;
      add("run", "", "R0", t, "", one(v));
      add("run", "", "reproduction_number_at_start", t, "ratio", one(d.runs.reff[i]));
      for (const s of SCENARIOS) {
        add("run", s, "infections", t, "infections", one(d.runs.total[s][i]));
        add("run", s, "infections_under5", t, "infections", one(d.runs.under5[s][i]));
        add("run", s, "day_large_outbreak_first_reached", t, "days", one(d.runs.p100day[s][i]));
      }
    });
    // ---- the site's earlier year-by-year reconstruction: modelled infections and reported cases by year
    const h = rs?.history;
    h?.years.forEach((yr, i) => {
      add("history", "", "modelled_infections", String(yr), "infections", [h.infections_med[i], h.infections_lo[i], h.infections_hi[i], "", ""]);
      add("history", "", "reported_cases", String(yr), "cases", one(h.reported[i]));
    });
    const cases = ctx?.cases?.[id];
    cases?.year.forEach((yr, i) => add("context_who_reported_cases", "", "reported_cases", String(yr), "cases", one(cases.cases[i])));
    if (id === "measles" && B) {
      for (const g of B.sens) {
        add("what_drives_the_range", "stop", "share_of_runs_with_large_outbreak", g.label, "proportion", one(g.pStop));
        add("what_drives_the_range", "keep", "share_of_runs_with_large_outbreak", g.label, "proportion", one(g.pKeep));
        add("what_drives_the_range", "stop", "day_large_outbreak_first_reached_middle_run", g.label, "days", one(g.arrive));
        add("what_drives_the_range", "stop", "infections_middle_run", g.label, "infections", one(g.stop));
        add("what_drives_the_range", "keep", "infections_middle_run", g.label, "infections", one(g.keep));
        add("what_drives_the_range", "stop_vs_keep", "difference_infections_middle_run", g.label, "infections", one(g.diff));
        add("what_drives_the_range", "", "runs_in_group", g.label, "runs", one(g.n));
      }
      for (const r of B.among.rows) {
        add("all_settings", "", "reproduction_number", r.name, "ratio", q(r.reff));
        add("all_settings", "stop", "share_of_runs_with_large_outbreak_within_2y", r.name, "proportion", one(r.pStop));
        add("all_settings", "keep", "share_of_runs_with_large_outbreak_within_2y", r.name, "proportion", one(r.pKeep));
      }
    }
  }
  for (const [vac, c] of Object.entries(ctx?.coverage ?? {})) {
    c.year.forEach((yr, i) => rows.push([data.iso, data.name, "", "context_wuenic_coverage", "", vac, String(yr), "percent", c.coverage[i] ?? "", "", "", "", ""]));
  }
  return rows;
}
