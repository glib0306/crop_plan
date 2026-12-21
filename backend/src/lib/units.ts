/** Unit conversions (exact international definitions). */
export const M_PER_FT = 0.3048;
export const M2_PER_FT2 = M_PER_FT * M_PER_FT;
export const M2_PER_HA = 10000;
export const M2_PER_ACRE = 4046.8564224;
export const KG_PER_LB = 0.45359237;
export const L_PER_US_GAL = 3.785411784;
export const MM_PER_IN = 25.4;

export type UnitSystem = 'metric' | 'imperial';

export const lengthToM = (v: number, u: UnitSystem) => (u === 'imperial' ? v * M_PER_FT : v);
export const areaToM2 = (v: number, u: UnitSystem) => (u === 'imperial' ? v * M2_PER_FT2 : v);

export function areaSummary(m2: number) {
  return {
    m2: round(m2, 2),
    ha: round(m2 / M2_PER_HA, 4),
    acre: round(m2 / M2_PER_ACRE, 4),
    ft2: round(m2 / M2_PER_FT2, 1),
  };
}

export function round(v: number, dp = 3): number {
  const f = Math.pow(10, dp);
  return Math.round(v * f) / f;
}
