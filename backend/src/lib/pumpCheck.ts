/**
 * Compare a recorded pump with a network's duty point (FR-020 pump records).
 *
 * Only one rated point (Q_r, H_r) is stored, so the pump curve is approximated by the usual
 * centrifugal shape H(Q) = H0 − k Q² with shut-off head H0 = 1.2 × H_r (typical 1.1-1.3)
 * and k = (H0 − H_r) / Q_r². This is a screening check: confirm with the maker's curve.
 *   adequate  : H(Q_req) ≥ H_req and Q_req ≤ 1.2 Q_r
 *   efficiency: running far from the rated point (Q_req < 0.5 Q_r or > 1.1 Q_r) is flagged
 *   motor     : required shaft power ≤ rated input power × pump efficiency
 */
const r = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export interface PumpRating { rated_flow_m3_h: number | null; rated_head_m: number | null; power_kw?: number | null; efficiency_pct?: number | null }
export interface Duty { flow_m3_h: number; required_head_m: number; shaft_power_kw?: number }

export function checkPump(p: PumpRating, duty: Duty) {
  const notes: string[] = [];
  if (p.rated_flow_m3_h == null || p.rated_head_m == null || !(p.rated_flow_m3_h > 0) || !(p.rated_head_m > 0)) {
    return { adequate: null, head_at_duty_m: null, notes: ['the pump record has no rated flow and head'], method: '' };
  }
  const H0 = 1.2 * p.rated_head_m;
  const k = (H0 - p.rated_head_m) / (p.rated_flow_m3_h * p.rated_flow_m3_h);
  const q = duty.flow_m3_h;
  const hAt = H0 - k * q * q;
  let ok = true;
  if (q > 1.2 * p.rated_flow_m3_h) { ok = false; notes.push(`design flow ${r(q, 2)} m³/h is beyond 120% of the rated ${p.rated_flow_m3_h} m³/h`); }
  if (hAt < duty.required_head_m) { ok = false; notes.push(`estimated head at the design flow ${r(hAt, 1)} m is below the required ${r(duty.required_head_m, 1)} m`); }
  else notes.push(`estimated head at the design flow ${r(hAt, 1)} m covers the required ${r(duty.required_head_m, 1)} m (margin ${r(hAt - duty.required_head_m, 1)} m; excess pressure is throttled or regulated)`);
  const ratio = q / p.rated_flow_m3_h;
  if (ratio < 0.5) notes.push(`runs at ${Math.round(ratio * 100)}% of rated flow: poor efficiency and possible overheating; a smaller pump fits better`);
  else if (ratio > 1.1 && ratio <= 1.2) notes.push(`runs at ${Math.round(ratio * 100)}% of rated flow: right of the best-efficiency point`);
  if (duty.shaft_power_kw != null && p.power_kw != null) {
    const avail = p.power_kw * ((p.efficiency_pct != null ? p.efficiency_pct : 100) / 100);
    if (duty.shaft_power_kw > p.power_kw) { ok = false; notes.push(`required shaft power ${r(duty.shaft_power_kw, 2)} kW exceeds the pump's ${p.power_kw} kW`); }
    else if (avail && duty.shaft_power_kw > avail) notes.push(`required power is close to the pump rating (${r(duty.shaft_power_kw, 2)} of ${p.power_kw} kW)`);
  }
  return { adequate: ok, head_at_duty_m: r(hAt, 2), load_pct_of_rated_flow: Math.round(ratio * 100), notes,
    method: 'curve H = H0 − kQ² through the rated point with H0 = 1.2 × rated head (screening estimate)' };
}
