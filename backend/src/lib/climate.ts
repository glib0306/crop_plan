/**
 * FR-019 climate calculations.
 * Growing degree days: averaging method with horizontal cutoffs
 *   GDD = max(0, (min(Tmax, Tcap) + max(Tmin, Tbase)) / 2 - Tbase)
 * (McMaster & Wilhelm 1997, method 2; Tbase 10 °C / Tcap 30 °C are the maize defaults).
 * Reference ET: Hargreaves (FAO-56 eq. 52) from daily temperatures when not observed.
 */
import { hargreavesET0 } from './irrigation';

export function gdd(tmin: number, tmax: number, base = 10, cap = 30): number {
  if (tmax < tmin) throw new RangeError('tmax must be >= tmin');
  const hi = Math.min(tmax, cap);
  const lo = Math.max(Math.min(tmin, cap), base);
  return Math.max(0, (Math.max(hi, base) + lo) / 2 - base);
}

export function dayOfYear(date: string): number {
  const d = new Date(date + 'T00:00:00Z');
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.floor((d.getTime() - start) / 86400000) + 1;
}

export interface Observation {
  observed_on: string; tmin_c?: number | null; tmax_c?: number | null; tmean_c?: number | null; rh_pct?: number | null;
  rain_mm?: number | null; wind_m_s?: number | null; solar_mj_m2?: number | null; et0_mm?: number | null;
}

/** Fill derived fields of one observation: tmean, frost flag, GDD, ET0 (Hargreaves if missing). */
export function deriveObservation(o: Observation, latitude: number, base = 10, cap = 30) {
  const out: any = { ...o };
  const errors: string[] = [];
  if (o.tmin_c != null && o.tmax_c != null && o.tmax_c < o.tmin_c) errors.push('tmax_c is below tmin_c');
  if (o.rh_pct != null && (o.rh_pct < 0 || o.rh_pct > 100)) errors.push('rh_pct must be 0-100');
  if (o.rain_mm != null && o.rain_mm < 0) errors.push('rain_mm must be >= 0');
  if (o.tmin_c != null && (o.tmin_c < -90 || o.tmin_c > 60)) errors.push('tmin_c out of physical range');
  if (o.tmax_c != null && (o.tmax_c < -90 || o.tmax_c > 60)) errors.push('tmax_c out of physical range');
  if (errors.length) return { errors };
  if (o.tmin_c != null && o.tmax_c != null) {
    if (out.tmean_c == null) out.tmean_c = Math.round(((o.tmin_c + o.tmax_c) / 2) * 100) / 100;
    out.gdd = Math.round(gdd(o.tmin_c, o.tmax_c, base, cap) * 100) / 100;
    if (out.et0_mm == null) out.et0_mm = Math.round(hargreavesET0(o.tmin_c, o.tmax_c, latitude, dayOfYear(o.observed_on)) * 100) / 100;
  }
  out.frost = o.tmin_c != null && o.tmin_c <= 0 ? 1 : 0;
  return { row: out, errors: [] as string[] };
}

/** Monthly summary of daily observations. */
export function monthlySummary(rows: Observation[]) {
  const by: Record<string, { n: number; tmean: number; tn: number; rain: number; et0: number; frost: number; gdd: number }> = {};
  for (const o of rows) {
    const k = o.observed_on.slice(0, 7);
    const b = by[k] || (by[k] = { n: 0, tmean: 0, tn: 0, rain: 0, et0: 0, frost: 0, gdd: 0 });
    b.n++;
    const tm = o.tmean_c != null ? Number(o.tmean_c) : o.tmin_c != null && o.tmax_c != null ? (Number(o.tmin_c) + Number(o.tmax_c)) / 2 : null;
    if (tm != null) { b.tmean += tm; b.tn++; }
    b.rain += Number(o.rain_mm || 0);
    b.et0 += Number(o.et0_mm || 0);
    if (o.tmin_c != null && Number(o.tmin_c) <= 0) b.frost++;
    if (o.tmin_c != null && o.tmax_c != null) b.gdd += gdd(Number(o.tmin_c), Number(o.tmax_c));
  }
  return Object.keys(by).sort().map((k) => ({
    month: k, days: by[k].n, tmean_c: by[k].tn ? Math.round((by[k].tmean / by[k].tn) * 10) / 10 : null,
    rain_mm: Math.round(by[k].rain * 10) / 10, et0_mm: Math.round(by[k].et0 * 10) / 10,
    water_balance_mm: Math.round((by[k].rain - by[k].et0) * 10) / 10, frost_days: by[k].frost, gdd: Math.round(by[k].gdd),
  }));
}
