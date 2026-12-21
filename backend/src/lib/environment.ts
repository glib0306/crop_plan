/**
 * Range checks for controlled-environment and water-quality readings.
 * Hydroponics: the system's own pH / EC targets (defaults pH 5.5-6.5, EC 1.2-2.5 mS/cm).
 * Aquaponics: FAO Fisheries Technical Paper 589 (Somerville et al. 2014) general ranges:
 *   pH 6-7, water 18-30 °C, DO >= 5 mg/L, TAN < 3 mg/L, nitrite < 1 mg/L, nitrate 5-150 mg/L.
 * Greenhouses / vertical farms: generic limits (air 10-35 °C, RH 50-90 %, CO2 <= 1500 ppm);
 * an environmental zone's own target range is applied to its matching parameter.
 * These are advisory flags for the record; nothing is actuated.
 */

export interface Reading {
  air_temp_c?: number | null; rh_pct?: number | null; co2_ppm?: number | null; ppfd_umol_m2_s?: number | null;
  water_temp_c?: number | null; ph?: number | null; ec_ms_cm?: number | null; do_mg_l?: number | null;
  tan_mg_l?: number | null; nitrite_mg_l?: number | null; nitrate_mg_l?: number | null;
}

type Limits = Partial<Record<keyof Reading, [number | null, number | null]>>;

export function limitsFor(subjectType: string, subject: any): { limits: Limits; source: string } {
  const n = (v: any, d: number) => (v == null || v === '' ? d : Number(v));
  switch (subjectType) {
    case 'hydroponic_system':
      return { source: 'system pH/EC targets; water 18-24 °C, DO >= 5 mg/L', limits: {
        ph: [n(subject.target_ph_min, 5.5), n(subject.target_ph_max, 6.5)], ec_ms_cm: [n(subject.target_ec_min, 1.2), n(subject.target_ec_max, 2.5)],
        water_temp_c: [18, 24], do_mg_l: [5, null], air_temp_c: [10, 35], rh_pct: [50, 90] } };
    case 'aquaponic_system':
      return { source: 'FAO 589 general aquaponic water-quality ranges', limits: {
        ph: [6, 7], water_temp_c: [18, 30], do_mg_l: [5, null], tan_mg_l: [null, 3], nitrite_mg_l: [null, 1], nitrate_mg_l: [5, 150] } };
    case 'environmental_zone': {
      const key: Record<string, keyof Reading> = { temperature: 'air_temp_c', humidity: 'rh_pct', lighting: 'ppfd_umol_m2_s', ventilation: 'co2_ppm', air_circulation: 'co2_ppm', microclimate: 'air_temp_c' };
      const k = key[subject.zone_type];
      const lim: Limits = {};
      if (k && (subject.target_min != null || subject.target_max != null)) lim[k] = [subject.target_min != null ? Number(subject.target_min) : null, subject.target_max != null ? Number(subject.target_max) : null];
      return { source: `zone target ${subject.zone_type}`, limits: lim };
    }
    default:
      return { source: 'generic protected-cropping limits', limits: { air_temp_c: [10, 35], rh_pct: [50, 90], co2_ppm: [null, 1500], ph: [5.5, 7], ec_ms_cm: [null, 3.5] } };
  }
}

export function checkReading(r: Reading, limits: Limits): string[] {
  const out: string[] = [];
  for (const [k, [lo, hi]] of Object.entries(limits) as [keyof Reading, [number | null, number | null]][]) {
    const v = r[k];
    if (v == null) continue;
    if (lo != null && v < lo) out.push(`${k} ${v} below ${lo}`);
    if (hi != null && v > hi) out.push(`${k} ${v} above ${hi}`);
  }
  return out;
}
