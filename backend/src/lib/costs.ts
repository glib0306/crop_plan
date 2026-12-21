/**
 * Calculated production costs (FR-024 seed and irrigation/energy costs).
 *
 * Seed:  seeds/ha = plants/ha × seeds per hill ÷ (germination × field emergence)
 *        kg/ha    = seeds/ha × thousand-seed weight (g) ÷ 10⁶
 *        (or a seed rate in kg/ha given directly)
 *        cost     = kg/ha × area (ha) × price per kg (+ waste allowance)
 * Pump energy: electrical kW given, or from the duty point:
 *        P (kW) = ρ g Q H / η = Q (m³/h) × H (m) / (367.2 × η)
 *        kWh    = P × hours per irrigation × irrigations;  cost = kWh × tariff
 *        water  = Q × hours × irrigations (m³)
 */
const r = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export interface SeedCostInput {
  area_ha: number;
  price_per_kg: number;
  seed_rate_kg_ha?: number;
  plants_per_ha?: number;
  seeds_per_hill?: number;
  germination_pct?: number;
  emergence_pct?: number;
  thousand_seed_weight_g?: number;
  waste_pct?: number;
}

export function seedCost(i: SeedCostInput) {
  if (!(i.area_ha > 0)) throw new RangeError('area_ha must be > 0');
  if (!(i.price_per_kg >= 0)) throw new RangeError('price_per_kg must be >= 0');
  let kgHa: number;
  let seedsHa: number | null = null;
  let method: string;
  if (i.seed_rate_kg_ha != null) {
    if (!(i.seed_rate_kg_ha > 0)) throw new RangeError('seed_rate_kg_ha must be > 0');
    kgHa = i.seed_rate_kg_ha;
    method = 'seed rate given';
  } else {
    if (!(i.plants_per_ha! > 0) || !(i.thousand_seed_weight_g! > 0)) throw new RangeError('give seed_rate_kg_ha, or plants_per_ha and thousand_seed_weight_g');
    const germ = (i.germination_pct != null ? i.germination_pct : 90) / 100;
    const emerg = (i.emergence_pct != null ? i.emergence_pct : 100) / 100;
    if (!(germ > 0 && germ <= 1 && emerg > 0 && emerg <= 1)) throw new RangeError('germination and emergence must be 1-100%');
    seedsHa = (i.plants_per_ha! * (i.seeds_per_hill || 1)) / (germ * emerg);
    kgHa = (seedsHa * i.thousand_seed_weight_g!) / 1e6;
    method = 'plants/ha × seeds per hill ÷ (germination × emergence) × thousand-seed weight';
  }
  const waste = 1 + (i.waste_pct || 0) / 100;
  const totalKg = kgHa * i.area_ha * waste;
  return { seeds_per_ha: seedsHa != null ? Math.round(seedsHa) : null, seed_kg_per_ha: r(kgHa, 3), total_seed_kg: r(totalKg, 3),
    cost: r(totalKg * i.price_per_kg, 2), cost_per_ha: r(kgHa * waste * i.price_per_kg, 2), method };
}

export interface EnergyCostInput {
  power_kw?: number;
  flow_m3_h?: number;
  head_m?: number;
  efficiency_pct?: number;
  hours_per_irrigation: number;
  irrigations: number;
  tariff_per_kwh: number;
}

export function pumpEnergyCost(i: EnergyCostInput) {
  if (!(i.hours_per_irrigation > 0) || !(i.irrigations >= 1)) throw new RangeError('hours_per_irrigation must be > 0 and irrigations >= 1');
  if (!(i.tariff_per_kwh >= 0)) throw new RangeError('tariff_per_kwh must be >= 0');
  let kw: number;
  let method: string;
  if (i.power_kw != null) {
    if (!(i.power_kw > 0)) throw new RangeError('power_kw must be > 0');
    kw = i.power_kw;
    method = 'pump input power given';
  } else {
    const eff = (i.efficiency_pct != null ? i.efficiency_pct : 60) / 100;
    if (!(i.flow_m3_h! > 0) || !(i.head_m! > 0) || !(eff > 0 && eff <= 1)) throw new RangeError('give power_kw, or flow_m3_h, head_m and efficiency_pct');
    kw = (i.flow_m3_h! * i.head_m!) / (367.2 * eff);
    method = 'P = Q × H / (367.2 × η)';
  }
  const hours = i.hours_per_irrigation * i.irrigations;
  const kwh = kw * hours;
  return { power_kw: r(kw, 3), pumping_hours: r(hours, 2), energy_kwh: r(kwh, 1), cost: r(kwh * i.tariff_per_kwh, 2),
    water_m3: i.flow_m3_h ? r(i.flow_m3_h * hours, 1) : null, method };
}
