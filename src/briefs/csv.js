// Long-format CSV of everything a country brief shows (and a little more), one row per number.
import { AGE_GROUPS } from "../common.js";

export const CSV_HEADER = ["iso", "country", "disease", "R0", "section", "scenario", "measure", "time", "unit", "median", "lower_95", "upper_95"];

export function briefRows(data, D, ctx) {
  const rows = [];
  const q = (x) => (x ? [x.med, x.lo, x.hi] : ["", "", ""]);
  for (const x of D) {
    const d = x.d;
    const add = (section, scenario, measure, time, unit, vals) => rows.push([data.iso, data.name, x.id, d.R0, section, scenario, measure, time, unit, ...vals]);
    add("summary", "", "model_population", "day 0", "people", [d.population, "", ""]);
    add("summary", "", "effective_susceptibility", "day 0", "proportion", [d.effSusc, "", ""]);
    add("summary", "", "outbreak_threshold_1_over_R0", "", "proportion", [d.threshold, "", ""]);
    add("summary", "", "Reff", "day 0", "ratio", [x.reffNow, "", ""]);
    add("ranking", "stop_vs_keep", "extra_infections_per_100k_5y", "", "per 100,000", q(x.extra100k));
    add("ranking", "stop_vs_keep", "rank_among_settings", "", `of ${x.nSettings}`, [x.rank, "", ""]);
    for (const s of ["keep", "half", "stop"]) {
      const S = d.scenarios[s];
      add("scenario", s, "infections_5y", "years 1-5", "infections", q(S.total));
      add("scenario", s, "infections_per_100k_5y", "years 1-5", "per 100,000", q(S.per100k));
      add("scenario", s, "infections_under5_5y", "years 1-5", "infections", q(S.under5));
      add("scenario", s, "peak_weekly_infections", "", "infections per week", q(S.peak));
      if (S.first100?.share) add("scenario", s, "days_to_100_infections", "", "days", [S.first100.med, S.first100.lo, S.first100.hi]);
      S.yearly.forEach((y, i) => add("scenario_yearly", s, "infections", `year ${i + 1}`, "infections", q(y)));
      S.byAge.forEach((v, i) => add("scenario_by_age", s, "infections_5y", AGE_GROUPS[i], "infections", [v, "", ""]));
      S.inc.med.forEach((v, w) => add("weekly", s, "new_infections", `week ${w + 1}`, "infections", [v, S.inc.lo[w], S.inc.hi[w]]));
    }
    for (const [k, c] of Object.entries(d.contrasts)) {
      add("contrast", k, "difference_infections_5y", "years 1-5", "infections", q(c.total));
      add("contrast", k, "difference_infections_under5_5y", "years 1-5", "infections", q(c.under5));
      c.yearly.forEach((y, i) => add("contrast_yearly", k, "difference_infections", `year ${i + 1}`, "infections", q(y)));
    }
    d.profile.forEach((r, i) => {
      const tot = r.s_unvacc + r.s_vacc + r.r_unvacc + r.r_vacc;
      add("immunity_by_age", "", "susceptible_unvaccinated", AGE_GROUPS[i], "people", [r.s_unvacc, "", ""]);
      add("immunity_by_age", "", "vaccinated_not_infected", AGE_GROUPS[i], "people", [r.s_vacc, "", ""]);
      add("immunity_by_age", "", "immune_after_infection_unvaccinated", AGE_GROUPS[i], "people", [r.r_unvacc, "", ""]);
      add("immunity_by_age", "", "vaccinated_and_infected", AGE_GROUPS[i], "people", [r.r_vacc, "", ""]);
      add("immunity_by_age", "", "effective_susceptibility", AGE_GROUPS[i], "proportion", [r.eff_susc, "", ""]);
      add("immunity_by_age", "", "population", AGE_GROUPS[i], "people", [tot, "", ""]);
    });
    for (const s of ["keep", "half", "stop"]) {
      const N = d.nointro[s];
      N.susc.forEach((v, i) => {
        const t = `day ${i * 28}`;
        add("no_introduction", s, "effective_susceptibility", t, "proportion", [v, "", ""]);
        add("no_introduction", s, "vaccinated_share", t, "proportion", [N.vacc[i], "", ""]);
        add("no_introduction", s, "Reff", t, "ratio", [N.reff[i], "", ""]);
      });
    }
    const cases = ctx?.cases?.[x.id];
    cases?.year.forEach((yr, i) => add("context_who_reported_cases", "", "reported_cases", String(yr), "cases", [cases.cases[i] ?? "", "", ""]));
  }
  for (const [vac, c] of Object.entries(ctx?.coverage ?? {})) {
    c.year.forEach((yr, i) => rows.push([data.iso, data.name, "", "", "context_wuenic_coverage", "", vac, String(yr), "percent", c.coverage[i] ?? "", "", ""]));
  }
  return rows;
}
