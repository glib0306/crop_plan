/**
 * FR-015 aquaponic system sizing (feed-rate ratio method, Rakocy et al., UVI;
 * FAO Fisheries Technical Paper 589, Somerville et al. 2014).
 *   daily feed (g)          = fish biomass (g) x feeding rate (% body weight / day)
 *   grow-bed area (m²)      = daily feed / feed-rate ratio (g feed / m² / day)
 *       leafy greens 40-50 g/m²/day, fruiting crops 50-80 g/m²/day (FAO 589)
 *   stocking density check  : <= 20 kg/m³ recommended for small-scale systems (FAO 589)
 *   water turnover          : pump flow should cycle the fish tank at least once per hour
 */
export interface AquaInput {
  fish_tank_volume_l: number;
  stocking_kg_m3?: number;      // planned density
  fish_biomass_kg?: number;     // or explicit biomass
  feeding_rate_pct: number;     // % body weight per day, typical 1-2
  crop_type: 'leafy' | 'fruiting';
  pump_flow_l_h?: number;
  grow_bed_area_m2?: number;    // existing, to check balance
}

export function aquaponicSizing(i: AquaInput) {
  if (!(i.fish_tank_volume_l > 0)) throw new RangeError('fish_tank_volume_l must be > 0');
  if (!(i.feeding_rate_pct > 0 && i.feeding_rate_pct <= 5)) throw new RangeError('feeding_rate_pct must be in (0, 5]');
  const volM3 = i.fish_tank_volume_l / 1000;
  const biomass = i.fish_biomass_kg != null ? i.fish_biomass_kg : (i.stocking_kg_m3 || 0) * volM3;
  if (!(biomass > 0)) throw new RangeError('give fish_biomass_kg or stocking_kg_m3');
  const density = biomass / volM3;
  const feed = biomass * 1000 * (i.feeding_rate_pct / 100);
  const [lo, hi] = i.crop_type === 'leafy' ? [40, 50] : [50, 80];
  const warnings: string[] = [];
  if (density > 20) warnings.push(`stocking density ${density.toFixed(1)} kg/m³ exceeds the 20 kg/m³ guideline for small systems; strong aeration and biofiltration are required`);
  const out: any = {
    fish_biomass_kg: round(biomass), stocking_kg_m3: round(density), daily_feed_g: round(feed),
    feed_rate_ratio_g_m2_day: [lo, hi],
    grow_bed_area_m2: { min: round(feed / hi), max: round(feed / lo) },
    method: 'feed-rate ratio (FAO 589)',
  };
  if (i.grow_bed_area_m2 != null) {
    const ratio = feed / i.grow_bed_area_m2;
    out.actual_ratio_g_m2_day = round(ratio);
    if (ratio < lo) warnings.push('too much plant area for the fish: expect nutrient deficiency; add fish or feed, or reduce beds');
    else if (ratio > hi) warnings.push('too little plant area for the fish: nitrate will accumulate; add grow beds or reduce feed');
    else out.balance = 'balanced';
  }
  if (i.pump_flow_l_h != null) {
    const turnover = i.pump_flow_l_h / i.fish_tank_volume_l;
    out.tank_turnover_per_h = round(turnover);
    if (turnover < 1) warnings.push('pump turns the fish tank over less than once per hour');
  }
  out.warnings = warnings;
  return out;
}

const round = (v: number) => Math.round(v * 100) / 100;
