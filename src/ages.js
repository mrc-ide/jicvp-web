// Age groups, read from an inputs file's age_breaks (never assumed). The model runs 21 groups: single years under
// five (0, 1, 2, 3, 4) and five-year groups from 5 to 79, then 80 and over. Pages show shares by age (immunity,
// susceptibility) for every model group, and counts by age (infections, people) in five-year groups, with the single
// years under five added into one 0–4 group so the bars are comparable. No DOM here: the engine and worker use it too.

/** lower bounds of the age groups, from "0;1;2;...;80;Inf" or an array; the last group is open-ended */
export function ageLower(breaks) {
  const b = Array.isArray(breaks) ? breaks : String(breaks).split(";");
  return b.map(Number).filter((x) => Number.isFinite(x));
}

/** label of each group: "0", "1", ... for single years, "5–9" for wider groups, "80+" for the last */
export function ageLabels(lower) {
  return lower.map((a, i) => {
    if (i === lower.length - 1) return `${a}+`;
    const hi = lower[i + 1] - 1;
    return hi === a ? `${a}` : `${a}–${hi}`;
  });
}

/** the same group in words, for sentences: "under one", "aged 1", "5 to 9", "80 and over" */
export function ageWords(lower, i) {
  if (i === lower.length - 1) return `${lower[i]} and over`;
  const a = lower[i], hi = lower[i + 1] - 1;
  if (hi === a) return a === 0 ? "under one" : `aged ${a}`;
  return `${a} to ${hi}`;
}

/** indices of the groups that lie wholly below age 5 */
export function under5Groups(lower) {
  return lower.map((a, i) => i).filter((i) => i < lower.length - 1 && lower[i + 1] <= 5);
}

/**
 * Five-year display groups: groups that lie inside the same five-year span are merged (the single years 0 to 4 into
 * 0–4), wider groups stay as they are. Returns { labels, groups }, where groups[k] lists the model groups in display
 * group k.
 */
export function fiveYearGroups(lower) {
  const groups = [], starts = [];
  lower.forEach((a, i) => {
    const s = Math.floor(a / 5) * 5;
    if (starts.length && starts.at(-1) === s && i < lower.length - 1 && lower[i + 1] <= s + 5) groups.at(-1).push(i);
    else { groups.push([i]); starts.push(a); }
  });
  return { labels: ageLabels(starts), groups };
}

/** sum a per-group array into the five-year display groups */
export function toFiveYear(lower, x) {
  return fiveYearGroups(lower).groups.map((g) => g.reduce((s, i) => s + x[i], 0));
}

/** population-weighted mean of a per-group share over some groups (pop[i] is the population of group i) */
export function weightedShare(share, pop, idx) {
  let s = 0, n = 0;
  for (const i of idx) { s += share[i] * pop[i]; n += pop[i]; }
  return n > 0 ? s / n : null;
}
