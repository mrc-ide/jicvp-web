// Immunity summaries computed from the model state (no model run needed).
//
// The effective reproduction number is the dominant eigenvalue of the next-generation matrix implied by PREVAIL's
// force of infection: someone of age j and vaccination stratum w infects, over their infectious period,
//   R0 (1 - m_w) * C[i, j] * S[i, v] (1 - m_v) / N_i
// people of age i and stratum v, where m is the vaccine's protection (it reduces both susceptibility and
// infectiousness in PREVAIL), C the contact matrix and N_i the population of age group i. Collapsing strata gives the
// age-by-age matrix M[i][j] = R0 e_i C[i, j] with e_i = sum_v S[i, v] (1 - m_v)^2 / N_i.
// (PREVAIL's own Reff output is the unweighted mean over age groups of the row sums of a related matrix, which is not
// a reproduction number: it reads about 0.5 in settings where measles is endemic. The site does not use it.)

/** state accessors for a flat state vector: get(name)(e) with e = age + nAge * stratum */
export function reproduction({ S, N, prot, contact, nAge, nVacc, R0 }) {
  const e = new Float64Array(nAge);
  for (let i = 0; i < nAge; i++) {
    let s = 0;
    for (let v = 0; v < nVacc; v++) { const k = i + nAge * v, q = 1 - prot[k]; s += S[k] * q * q; }
    e[i] = N[i] > 0 ? s / N[i] : 0;
  }
  // power iteration on M = R0 * diag(e) * C  (contact is flat, column-major: C[i, j] = contact[i + nAge * j])
  let x = new Float64Array(nAge).fill(1), lam = 0;
  for (let it = 0; it < 200; it++) {
    const y = new Float64Array(nAge);
    for (let i = 0; i < nAge; i++) {
      let s = 0;
      for (let j = 0; j < nAge; j++) s += contact[i + nAge * j] * x[j];
      y[i] = R0 * e[i] * s;
    }
    let norm = 0;
    for (let i = 0; i < nAge; i++) norm += y[i];
    if (!(norm > 0)) return 0;
    for (let i = 0; i < nAge; i++) y[i] /= norm;
    const next = norm / x.reduce((a, b) => a + b, 0);
    x = y;
    if (Math.abs(next - lam) < 1e-10 * Math.max(1, next)) { lam = next; break; }
    lam = next;
  }
  return lam;
}

/**
 * Immunity summary of a population given as compartment arrays indexed [age + nAge * stratum]:
 *   S (susceptible), other (everyone else). Returns population, the effective reproduction number, effective
 *   susceptibility (susceptibles weighted by 1 - vaccine protection, as a share of the population), the share in a
 *   vaccinated stratum, and effective susceptibility by age group.
 */
export function immunity({ S, other, prot, contact, nAge, nVacc, R0 }) {
  const N = new Float64Array(nAge), sEffAge = new Float64Array(nAge);
  let pop = 0, sEff = 0, vac = 0;
  for (let i = 0; i < nAge; i++) {
    for (let v = 0; v < nVacc; v++) {
      const k = i + nAge * v, n = S[k] + other[k];
      N[i] += n;
      if (v > 0) vac += n;
      sEffAge[i] += S[k] * (1 - prot[k]);
    }
    pop += N[i];
    sEff += sEffAge[i];
  }
  return {
    population: pop,
    reff: reproduction({ S, N, prot, contact, nAge, nVacc, R0 }),
    susc: pop > 0 ? sEff / pop : 0,
    vacc: pop > 0 ? vac / pop : 0,
    suscByAge: Array.from(sEffAge, (v, i) => (N[i] > 0 ? v / N[i] : 0)),
    popByAge: Array.from(N),
  };
}
