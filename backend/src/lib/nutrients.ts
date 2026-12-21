/**
 * FR-021 fertiliser and nutrient calculations.
 *
 * Product quantities use the standard sequential method taught in extension
 * guides: satisfy P2O5 first (usually a compound such as DAP that also supplies
 * N), then K2O (usually MOP), then top up N with the most concentrated N source.
 * Quantities: kg product = kg nutrient / (grade % / 100).
 *
 * Soil-test adjustment uses simple sufficiency classes (Olsen P, exchangeable K)
 * that are common defaults; regional calibration tables should replace them.
 */
export interface NutrientTarget { n: number; p2o5: number; k2o: number }
export interface Product { id?: number; name: string; n_pct: number; p2o5_pct: number; k2o_pct: number; price_per_kg?: number | null }

export interface PlanLine { product: string; product_id?: number; kg_per_ha: number; kg_total: number; supplies: NutrientTarget; cost: number | null }

const r = (v: number, dp = 2) => Math.round(v * Math.pow(10, dp)) / Math.pow(10, dp);

export function fertilizerQuantities(target: NutrientTarget, products: Product[], areaHa = 1) {
  if (target.n < 0 || target.p2o5 < 0 || target.k2o < 0) throw new RangeError('targets must be >= 0');
  if (!(areaHa > 0)) throw new RangeError('area must be > 0');
  const remaining = { ...target };
  const used: PlanLine[] = [];
  const warnings: string[] = [];
  const add = (p: Product, kg: number) => {
    if (kg <= 1e-9) return;
    const s = { n: (kg * p.n_pct) / 100, p2o5: (kg * p.p2o5_pct) / 100, k2o: (kg * p.k2o_pct) / 100 };
    remaining.n -= s.n; remaining.p2o5 -= s.p2o5; remaining.k2o -= s.k2o;
    used.push({ product: p.name, product_id: p.id, kg_per_ha: r(kg), kg_total: r(kg * areaHa), supplies: { n: r(s.n), p2o5: r(s.p2o5), k2o: r(s.k2o) },
      cost: p.price_per_kg != null ? r(kg * areaHa * Number(p.price_per_kg)) : null });
  };
  // 1. phosphorus: highest P2O5 grade
  const pSrc = products.filter((p) => p.p2o5_pct > 0).sort((a, b) => b.p2o5_pct - a.p2o5_pct)[0];
  if (remaining.p2o5 > 0) {
    if (pSrc) add(pSrc, (remaining.p2o5 / pSrc.p2o5_pct) * 100);
    else warnings.push('no phosphorus product available');
  }
  // 2. potassium: highest K2O grade, preferring products with little P (avoid P overshoot)
  const kSrc = products.filter((p) => p.k2o_pct > 0).sort((a, b) => (b.k2o_pct - b.p2o5_pct) - (a.k2o_pct - a.p2o5_pct))[0];
  if (remaining.k2o > 1e-9) {
    if (kSrc) add(kSrc, (remaining.k2o / kSrc.k2o_pct) * 100);
    else warnings.push('no potassium product available');
  }
  // 3. nitrogen top-up: highest N grade with least P and K
  const nSrc = products.filter((p) => p.n_pct > 0).sort((a, b) => (b.n_pct - b.p2o5_pct - b.k2o_pct) - (a.n_pct - a.p2o5_pct - a.k2o_pct))[0];
  if (remaining.n > 1e-9) {
    if (nSrc) add(nSrc, (remaining.n / nSrc.n_pct) * 100);
    else warnings.push('no nitrogen product available');
  }
  const balance = { n: r(-remaining.n), p2o5: r(-remaining.p2o5), k2o: r(-remaining.k2o) }; // + = oversupply
  for (const [k, v] of Object.entries(balance)) if (v > 5) warnings.push(`${k} oversupplied by ${v} kg/ha (compound product ratio)`);
  const costs = used.map((u) => u.cost);
  return {
    lines: used,
    supplied: { n: r(target.n + balance.n), p2o5: r(target.p2o5 + balance.p2o5), k2o: r(target.k2o + balance.k2o) },
    balance_kg_ha: balance,
    total_cost: costs.every((c) => c != null) ? r(costs.reduce((s: number, c) => s + (c as number), 0)) : null,
    method: 'sequential: P2O5 source, then K2O source, then N top-up',
    warnings,
  };
}

/** Adjust a crop's nutrient recommendation for soil test values and the previous crop. */
export function soilAdjustedTarget(base: NutrientTarget, soil: { p_mg_kg?: number | null; k_mg_kg?: number | null; organic_matter_pct?: number | null }, previousLegume = false) {
  const notes: string[] = [];
  const factor = (v: number | null | undefined, low: number, high: number, label: string) => {
    if (v == null) { notes.push(`${label}: no soil test, full recommendation used`); return 1; }
    if (v < low) { notes.push(`${label} ${v} mg/kg is low (< ${low}): full rate`); return 1; }
    if (v <= high) { notes.push(`${label} ${v} mg/kg is medium: 50% rate`); return 0.5; }
    notes.push(`${label} ${v} mg/kg is high (> ${high}): maintenance 25% rate`);
    return 0.25;
  };
  const pf = factor(soil.p_mg_kg, 10, 20, 'Olsen P');
  const kf = factor(soil.k_mg_kg, 120, 250, 'Exchangeable K');
  let nCredit = 0;
  if (previousLegume) { nCredit += 40; notes.push('previous legume: 40 kg N/ha credit'); }
  if (soil.organic_matter_pct != null && soil.organic_matter_pct > 3) {
    const c = Math.min(40, Math.round((soil.organic_matter_pct - 3) * 20));
    nCredit += c; notes.push(`organic matter ${soil.organic_matter_pct}%: ${c} kg N/ha mineralisation credit`);
  }
  return {
    target: { n: Math.max(0, r(base.n - nCredit)), p2o5: r(base.p2o5 * pf), k2o: r(base.k2o * kf) },
    notes,
    method: 'sufficiency classes (Olsen P 10/20 mg/kg, K 120/250 mg/kg) - default thresholds, calibrate regionally',
  };
}

/** Nutrient balance: applied minus removed by harvest (kg/ha). */
export function nutrientBalance(applied: NutrientTarget, yieldTHa: number, removalPerT: NutrientTarget) {
  const removed = { n: r(yieldTHa * removalPerT.n), p2o5: r(yieldTHa * removalPerT.p2o5), k2o: r(yieldTHa * removalPerT.k2o) };
  return { applied, removed, balance: { n: r(applied.n - removed.n), p2o5: r(applied.p2o5 - removed.p2o5), k2o: r(applied.k2o - removed.k2o) } };
}
