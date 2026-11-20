// Derived quantities and the auto-generated key messages for a country brief. Everything here is computed from the
// precomputed JSON (data/precomputed/<ISO>.json and overview.json); nothing is hand-written per country.
import { DISEASE_COLOR, compact, esc, nice, pct } from "../common.js";

export const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
/** "a, b and c" */
export const listText = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const lc = (s) => s.toLowerCase();
/** a country name as it reads mid-sentence ("the United Kingdom") */
export const inText = (name) => (/^(United |Democratic Republic|Republic of|Netherlands|Philippines|Gambia|Central African)/.test(name) ? `the ${name}` : name);
const maxBy = (xs, f) => xs.reduce((a, b) => (f(b) > f(a) ? b : a));
const minBy = (xs, f) => xs.reduce((a, b) => (f(b) < f(a) ? b : a));
const perK = (q, pop) => (q ? { lo: (1e5 * q.lo) / pop, med: (1e5 * q.med) / pop, hi: (1e5 * q.hi) / pop } : null);
/** share of a whole, written as a whole percentage ("28%"), or "<1%" */
const share = (v) => (v > 0 && v < 0.005 ? "<1%" : pct(v));

/** per-disease summary for one country, in meta.diseases order */
export function deriveBrief(meta, overview, data) {
  return meta.diseases.filter((dm) => data.diseases[dm.id]).map((dm) => {
    const d = data.diseases[dm.id];
    const pop = d.population;
    const S = d.scenarios, C = d.contrasts;
    const sk = C.stop_vs_keep, sh = C.stop_vs_half, hk = C.half_vs_keep;
    const rows = overview.rows.filter((r) => r.disease === dm.id);
    const ranked = [...rows].sort((a, b) => b.extraStopPer100k.med - a.extraStopPer100k.med);
    const rank = ranked.findIndex((r) => r.iso === data.iso) + 1;
    const yearly = sk.yearly.map((q) => q.med);
    const peakYear = yearly.indexOf(Math.max(...yearly)) + 1;
    const u5pop = d.profile[0] ? d.profile[0].s_unvacc + d.profile[0].s_vacc + d.profile[0].r_unvacc + d.profile[0].r_vacc : null;
    return {
      id: dm.id,
      label: dm.label,
      color: DISEASE_COLOR[dm.id],
      R0: d.R0,
      pop,
      u5popShare: u5pop ? u5pop / pop : null,
      effSusc: d.effSusc,
      threshold: d.threshold,
      reffNow: d.nointro.keep.reff[0],
      extra: sk.total,
      extra100k: perK(sk.total, pop),
      u5keep: S.keep.under5,
      u5stop: S.stop.under5,
      u5extra: sk.under5,
      halfSaves: sh.total, // stop - half: what running routine immunisation at half its level averts, relative to stopping
      halfCost: hk.total, // half - keep
      halfShare: sk.total.med > 0 ? sh.total.med / sk.total.med : null,
      firstYearRel: S.keep.yearly[0].med > 0 ? sk.yearly[0].med / S.keep.yearly[0].med : null,
      yearly: sk.yearly,
      peakYear,
      rank,
      nSettings: rows.length,
      ranked,
      d,
    };
  });
}

/**
 * Three or four plain sentences from the numbers. Returns HTML strings (numbers in <strong>).
 * 1. where stopping routine immunisation costs most (per 100,000) and how this setting ranks
 * 2. timing: the first wave looks alike across scenarios; when the gap opens; timing shifts
 * 3. children under five
 * 4. what keeping half of routine immunisation saves
 */
export function keyMessages(D, countryName) {
  const out = [];
  const B = (s) => `<strong>${s}</strong>`;
  const pos = D.filter((x) => x.extra.med > 0);

  // 1. largest consequence
  if (pos.length) {
    const lead = maxBy(pos, (x) => x.extra100k.med);
    const others = D.filter((x) => x !== lead);
    let s = `If routine immunisation stops, ${B(lc(lead.label))} shows the largest modelled increase: about ${B(`${compact(lead.extra.med)} extra infections`)} over five years `
      + `(95% interval ${compact(lead.extra.lo)} to ${compact(lead.extra.hi)}), or ${B(nice(lead.extra100k.med))} per 100,000 people, compared with keeping pre-crisis vaccination. `
      + `On this measure ${esc(inText(countryName))} ranks ${ordinal(lead.rank)} of the ${lead.nSettings} settings modelled for ${lc(lead.label)} (1st is the largest increase).`;
    if (others.length) {
      s += ` The equivalent figures are ${listText(others.map((x) => `${nice(x.extra100k.med)} per 100,000 for ${lc(x.label)}`))}.`;
    }
    out.push(s);
  } else {
    out.push(`In ${esc(inText(countryName))} the model shows no clear increase in infections over five years if routine immunisation stops, for any of the three diseases.`);
  }

  // 2. timing
  {
    const parts = [];
    const fy = D.map((x) => x.firstYearRel).filter((v) => v != null);
    const allAbove = D.every((x) => x.reffNow > 1);
    if (allAbove) {
      parts.push(`All three diseases start above their outbreak threshold (effective reproduction number now ${listText(D.map((x) => `${nice(x.reffNow, 1)} for ${lc(x.label)}`))}), so in the model an introduction causes a large first wave whichever scenario is followed.`);
    }
    if (fy.length && Math.max(...fy) < 0.1) {
      const cap = Math.max(1, Math.ceil(100 * Math.max(...fy)));
      parts.push(`In the first year the three scenarios differ by ${B(`less than ${cap}%`)}.`);
    }
    const sig = pos.filter((x) => x.extra.lo > 0);
    if (sig.length) {
      const years = listText(sig.map((x) => `year ${x.peakYear} for ${lc(x.label)}`));
      parts.push(sig.every((x) => x.peakYear >= 2)
        ? `The cost of stopping comes later: the gap between scenarios is widest in ${B(years)}.`
        : `The gap between scenarios is widest in ${B(years)}.`);
    }
    // timing shifts: a bigger wave when routine immunisation stops can leave fewer people susceptible the year after
    const shifts = D.map((x) => {
      const peak = x.yearly[x.peakYear - 1];
      const neg = x.yearly.map((q, i) => ({ q, y: i + 1 })).filter((o) => o.y > x.peakYear && o.q.hi < 0);
      if (!neg.length || !(peak.med > 0)) return null;
      const worst = minBy(neg, (o) => o.q.med);
      return { x, peak, worst, ratio: -worst.q.med / peak.med };
    }).filter((o) => o && o.ratio >= 0.4);
    if (shifts.length) {
      const s = maxBy(shifts, (o) => o.ratio);
      parts.push(`Some of the difference is timing: for ${lc(s.x.label)}, year ${s.x.peakYear} has about ${compact(s.peak.med)} more infections but year ${s.worst.y} has about ${compact(-s.worst.q.med)} fewer, because the bigger wave leaves fewer people susceptible.`);
    }
    if (parts.length) out.push(parts.join(" "));
  }

  // 3. children under five
  {
    const ok = D.filter((x) => x.extra.lo > 0 && x.u5extra && x.u5extra.med / x.extra.med > 0.05);
    if (ok.length) {
      const u5pop = D.find((x) => x.u5popShare)?.u5popShare;
      const shares = ok.map((x) => `${B(pct(Math.min(1, x.u5extra.med / x.extra.med)))} of the extra ${lc(x.label)}`);
      let s = `Young children carry much of the cost. ${u5pop ? `Children under five are about ${pct(u5pop)} of the population but` : "Children under five"} would account for ${listText(shares)} infections if routine immunisation stops.`;
      const big = maxBy(D, (x) => x.u5stop.med / x.u5keep.med);
      const rel = big.u5stop.med / big.u5keep.med - 1;
      if (rel >= 0.1) {
        s += ` For ${lc(big.label)}, infections in under-fives rise by ${B(pct(rel))}, from ${compact(big.u5keep.med)} to ${compact(big.u5stop.med)} over five years.`;
      }
      out.push(s);
    }
  }

  // 4. value of keeping half
  {
    // only where both the extra infections and what keeping half averts are clearly above zero
    const ok = D.filter((x) => x.extra.lo > 0 && x.halfSaves.lo > 0 && x.halfShare != null && x.halfShare >= 0 && x.halfShare <= 1.05);
    if (ok.length) {
      const lo = minBy(ok, (x) => x.halfShare), hi = maxBy(ok, (x) => x.halfShare);
      const what = ok.length === 1 || lo === hi
        ? `about ${B(share(Math.min(1, lo.halfShare)))} of the extra ${lc(lo.label)} infections`
        : `between ${B(share(lo.halfShare))} (${lc(lo.label)}) and ${B(share(Math.min(1, hi.halfShare)))} (${lc(hi.label)}) of the extra infections`;
      out.push(`Keeping routine immunisation going at even half its pre-crisis level would avert ${what} that stopping it would cause.`);
    }
  }
  return out;
}
