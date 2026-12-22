// What the precomputed scenarios are, shared by scripts/precompute.mjs (national results) and
// scripts/precompute_r0_sweep.mjs (the R0 sweep for the story), so the sweep's runs are the national runs' own
// scenarios, seeds and runs: over 5 years, with 10 infections introduced at the start of each year on top of whatever
// is circulating today.
export const YEARS = 5;
export const DAYS = 365 * YEARS;
export const SEED = 20261120;
export const SCENARIOS = { keep: 1, half: 0.5, stop: 0 };
export const INTRO = Array.from({ length: YEARS }, (_, y) => ({ day: 365 * y, n: 10 }));
/** routine immunisation at `coverage` times the latest reported; r0Factor scales every fitted run's R0 (default 1: left out) */
export const scenario = (coverage, r0Factor = 1) => ({ days: DAYS, coverage: [coverage], seeds: INTRO, ...(r0Factor !== 1 ? { r0Factor } : {}) });
