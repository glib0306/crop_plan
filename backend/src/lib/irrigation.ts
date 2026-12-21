/**
 * FR-020 / FR-030 irrigation calculations. Validated engineering methods:
 *
 *  - Extraterrestrial radiation Ra: FAO-56 eq. 21-25 (Allen et al. 1998).
 *  - Reference ET (Hargreaves): FAO-56 eq. 52, ET0 = 0.0023 (Tmean + 17.8) (Tmax - Tmin)^0.5 · 0.408 Ra
 *  - Crop ET: ETc = Kc · ET0 (FAO-56 single crop coefficient).
 *  - Effective rainfall (monthly, FAO/CROPWAT "dependable rain" formula):
 *      P <= 70 mm: Peff = max(0.6 P - 10, 0);  P > 70 mm: Peff = 0.8 P - 24
 *  - Net / gross irrigation: In = max(ETc - Peff, 0); Ig = In / efficiency.
 *  - Pipe friction: Hazen-Williams (SI) hf = 10.67 L Q^1.852 / (C^1.852 D^4.87),
 *    with Christiansen's F factor for laterals with N equally spaced outlets.
 * Results are recommendations only: nothing here operates equipment.
 */
const GSC = 0.082; // solar constant, MJ m-2 min-1

export function extraterrestrialRadiation(latDeg: number, dayOfYear: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365);
  const delta = 0.409 * Math.sin((2 * Math.PI * dayOfYear) / 365 - 1.39);
  const ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(delta))));
  return ((24 * 60) / Math.PI) * GSC * dr * (ws * Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.sin(ws));
}

export function hargreavesET0(tmin: number, tmax: number, latDeg: number, dayOfYear: number): number {
  if (tmax < tmin) throw new RangeError('tmax must be >= tmin');
  const ra = extraterrestrialRadiation(latDeg, dayOfYear);
  const tmean = (tmax + tmin) / 2;
  return Math.max(0, 0.0023 * (tmean + 17.8) * Math.sqrt(tmax - tmin) * 0.408 * ra);
}

export function effectiveRainfallMonthly(p: number): number {
  return p <= 70 ? Math.max(0.6 * p - 10, 0) : 0.8 * p - 24;
}

export function hazenWilliamsHeadLoss(lengthM: number, flowM3s: number, diameterM: number, c = 140): number {
  return (10.67 * lengthM * Math.pow(flowM3s, 1.852)) / (Math.pow(c, 1.852) * Math.pow(diameterM, 4.87));
}

/** Christiansen F factor, first outlet one full spacing from the inlet. */
export function christiansenF(outlets: number, m = 1.852): number {
  if (outlets < 1) return 1;
  return 1 / (m + 1) + 1 / (2 * outlets) + Math.sqrt(m - 1) / (6 * outlets * outlets);
}

export const METHOD_EFFICIENCY: Record<string, number> = {
  drip: 0.9, subsurface: 0.92, micro_sprinkler: 0.85, sprinkler: 0.75, pivot: 0.85, furrow: 0.6, flood: 0.5,
};

export interface IrrigationInput {
  area_m2: number;
  method: string;
  efficiency_pct?: number;
  period_days: number;
  kc: number;
  /** either ET0 directly (mm/day) or temperatures + latitude for Hargreaves */
  et0_mm_day?: number;
  tmin_c?: number;
  tmax_c?: number;
  latitude?: number;
  day_of_year?: number;
  rainfall_mm?: number; // total over the period
  /** optional system checks */
  emitter_flow_l_h?: number;
  emitter_spacing_m?: number;
  lateral_spacing_m?: number;
  available_water_m3?: number;
  lateral?: { length_m: number; inner_diameter_mm: number; outlets: number; c?: number };
}

export function irrigationRequirement(i: IrrigationInput) {
  const warnings: string[] = [];
  if (!(i.area_m2 > 0)) throw new RangeError('area_m2 must be > 0');
  if (!(i.period_days > 0)) throw new RangeError('period_days must be > 0');
  if (!(i.kc > 0 && i.kc < 2)) throw new RangeError('kc must be between 0 and 2');
  let et0 = i.et0_mm_day;
  let et0Method = 'given';
  if (et0 == null) {
    if (i.tmin_c == null || i.tmax_c == null || i.latitude == null || i.day_of_year == null) {
      throw new RangeError('give et0_mm_day, or tmin_c + tmax_c + latitude + day_of_year for Hargreaves');
    }
    et0 = hargreavesET0(i.tmin_c, i.tmax_c, i.latitude, i.day_of_year);
    et0Method = 'Hargreaves (FAO-56 eq. 52)';
    warnings.push('Hargreaves ET0 is less accurate than Penman-Monteith in humid or windy climates (about ±15-25%).');
  }
  const eff = i.efficiency_pct != null ? i.efficiency_pct / 100 : METHOD_EFFICIENCY[i.method] || 0.7;
  if (eff <= 0 || eff > 1) throw new RangeError('efficiency must be in (0, 100]');
  const etc = i.kc * et0 * i.period_days;
  // The CROPWAT formula is monthly; scale it to the period length.
  const rain = i.rainfall_mm || 0;
  const monthFactor = i.period_days / 30.4;
  const peff = monthFactor > 0 ? effectiveRainfallMonthly(rain / monthFactor) * monthFactor : 0;
  const net = Math.max(etc - peff, 0);
  const gross = net / eff;
  const volume = (gross / 1000) * i.area_m2;
  const out: any = {
    et0_mm_day: r(et0, 2), et0_method: et0Method, kc: i.kc, etc_mm: r(etc, 1), effective_rain_mm: r(peff, 1),
    net_irrigation_mm: r(net, 1), efficiency_pct: r(eff * 100, 1), gross_irrigation_mm: r(gross, 1),
    gross_volume_m3: r(volume, 2), daily_volume_m3: r(volume / i.period_days, 2),
    uncertainty: 'Assumes no change in soil water storage and no deep percolation beyond the efficiency loss; ±20% typical for estimated inputs.',
  };
  if (i.emitter_flow_l_h && i.emitter_spacing_m && i.lateral_spacing_m) {
    const rate = i.emitter_flow_l_h / (i.emitter_spacing_m * i.lateral_spacing_m); // mm/h
    out.application_rate_mm_h = r(rate, 2);
    out.run_time_h_per_day = r(gross / i.period_days / rate, 2);
    out.emitters = Math.ceil(i.area_m2 / (i.emitter_spacing_m * i.lateral_spacing_m));
    out.system_flow_m3_h = r((out.emitters * i.emitter_flow_l_h) / 1000, 2);
  }
  if (i.lateral && i.emitter_flow_l_h) {
    const q = (i.lateral.outlets * i.emitter_flow_l_h) / 1000 / 3600;
    const hf = hazenWilliamsHeadLoss(i.lateral.length_m, q, i.lateral.inner_diameter_mm / 1000, i.lateral.c || 140);
    const F = christiansenF(i.lateral.outlets);
    out.lateral_head_loss_m = r(hf * F, 3);
    out.lateral_F = r(F, 4);
    if (hf * F > 2) warnings.push('Lateral friction loss exceeds about 2 m: emitter flow will vary by more than about 10%. Shorten the lateral or increase its diameter.');
  }
  if (i.available_water_m3 != null && volume > i.available_water_m3) {
    warnings.push(`Requirement (${r(volume, 1)} m³) exceeds available water (${i.available_water_m3} m³): apply deficit irrigation or reduce the irrigated area.`);
  }
  out.warnings = warnings;
  return out;
}

const r = (v: number, dp: number) => Math.round(v * Math.pow(10, dp)) / Math.pow(10, dp);
