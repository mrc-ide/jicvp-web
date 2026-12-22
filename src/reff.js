// Immunity summaries computed from the model state (no model run needed).
//
// The effective reproduction number is the dominant eigenvalue of the next-generation matrix implied by PREVAIL's
// force of infection: someone of age j and vaccination stratum w infects, over their infectious period,
//   R0 (1 - m_w) * C[i, j] * S[i, v] (1 - m_v) (1 - q_i) / N_j
// people of age i and stratum v, where m is the vaccine's protection (it reduces both susceptibility and
// infectiousness in PREVAIL), q_i the protection infants of age group i get from their mothers' antibodies, C the
// contact matrix and N_j the population of age group j. Collapsing strata gives a matrix with the same dominant
// eigenvalue as M[i][j] = R0 e_i C[i, j] with e_i = (1 - q_i) sum_v S[i, v] (1 - m_v)^2 / N_i.
// This is PREVAIL's effective_reproduction_number() and maternal_protection() (R/immunity_history.R, version 0.6.7),
// the number PREVAIL::write_jicvp_inputs() stores as each world's `reff`.

/**
 * Reduction in susceptibility from maternal antibodies by age group, as the model applies it to a state
 * (PREVAIL's maternal_protection(); the model's `maternal_protection`). Compartments are flat arrays
 * [age + nAge * (stratum + nVacc * risk)]. Among people of reproductive age (age groups repro_low..repro_high,
 * 1-based, weighted by repro_weight), the share vaccinated and never infected (S and E in a vaccinated stratum) and
 * the share ever infected (I, R, Is, Rc) give m = protection_weight_vacc * vaccinated + protection_weight_rec *
 * infected, capped to [0, 1], applied to age groups 1..age_maternal_protection_ends.
 * `p` holds those model parameters; repro_weight may have one column per migration change, and the last is used.
 */
export function maternalProtection({ S, E, I, R, Is, Rc }, p, nAge, nVacc) {
  const out = new Float64Array(nAge);
  const rw = p.repro_weight, off = rw.length - nAge; // last column of repro_weight [n_age x changes]
  let vacc = 0, nat = 0, all = 0;
  const n = S.length;
  for (let e = 0; e < n; e++) {
    const i = e % nAge, v = Math.floor(e / nAge) % nVacc;
    if (i + 1 < p.repro_low || i + 1 > p.repro_high) continue;
    const w = rw[off + i];
    const s = S[e] + (E ? E[e] : 0);
    const d = (I ? I[e] : 0) + (R ? R[e] : 0) + (Is ? Is[e] : 0) + (Rc ? Rc[e] : 0);
    if (nVacc > 1 && v > 0) vacc += s * w;
    nat += d * w;
    all += (s + d) * w;
  }
  if (!(all > 0)) return out;
  const m = Math.min(Math.max(p.protection_weight_vacc * vacc / all + p.protection_weight_rec * nat / all, 0), 1);
  for (let i = 0; i < nAge; i++) out[i] = i + 1 <= p.age_maternal_protection_ends ? m : 0;
  return out;
}

/** S and prot are flat [age + nAge * stratum], N the population by age group, maternal (optional) the reduction in
 *  susceptibility by age group from maternalProtection() */
export function reproduction({ S, N, prot, contact, nAge, nVacc, R0, maternal = null }) {
  const e = new Float64Array(nAge);
  for (let i = 0; i < nAge; i++) {
    let s = 0;
    for (let v = 0; v < nVacc; v++) { const k = i + nAge * v, q = 1 - prot[k]; s += S[k] * q * q; }
    e[i] = (N[i] > 0 ? s / N[i] : 0) * (maternal ? 1 - maternal[i] : 1);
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
