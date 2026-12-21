/**
 * FR-024 agricultural economics.
 *   revenue        = yield (t) x price (per t)
 *   variable cost  = sum of cost categories (seed, fertiliser, irrigation, labour, machinery, energy, chemicals, other)
 *   gross margin   = revenue - variable cost
 *   break-even yield = variable cost / price;  break-even price = variable cost / yield
 */
export const COST_CATEGORIES = ['seed', 'fertilizer', 'irrigation', 'labor', 'machinery', 'energy', 'chemical', 'other'] as const;
export type CostCategory = typeof COST_CATEGORIES[number];

export interface ScenarioInput {
  name?: string;
  area_ha: number;
  yield_t_ha: number;
  price_per_t: number;
  costs_per_ha: Partial<Record<CostCategory, number>>;
}

const r = (v: number) => Math.round(v * 100) / 100;

export function grossMargin(s: ScenarioInput) {
  if (!s || typeof s !== 'object') throw new RangeError('each scenario must be an object');
  if (!(Number.isFinite(s.area_ha) && s.area_ha > 0)) throw new RangeError('area_ha must be a number > 0');
  if (!(Number.isFinite(s.yield_t_ha) && s.yield_t_ha >= 0) || !(Number.isFinite(s.price_per_t) && s.price_per_t >= 0)) {
    throw new RangeError('yield_t_ha and price_per_t must be numbers >= 0');
  }
  if (s.costs_per_ha == null || typeof s.costs_per_ha !== 'object') throw new RangeError('costs_per_ha must be an object of cost per hectare by category');
  for (const c of COST_CATEGORIES) {
    const v = s.costs_per_ha[c];
    if (v != null && !(Number.isFinite(Number(v)) && Number(v) >= 0)) throw new RangeError(`costs_per_ha.${c} must be a number >= 0`);
  }
  const costHa = COST_CATEGORIES.reduce((sum, c) => sum + Number(s.costs_per_ha[c] || 0), 0);
  const revHa = s.yield_t_ha * s.price_per_t;
  const gmHa = revHa - costHa;
  return {
    name: s.name || 'scenario',
    revenue_per_ha: r(revHa), cost_per_ha: r(costHa), gross_margin_per_ha: r(gmHa),
    revenue_total: r(revHa * s.area_ha), cost_total: r(costHa * s.area_ha), gross_margin_total: r(gmHa * s.area_ha),
    margin_pct: revHa > 0 ? r((gmHa / revHa) * 100) : null,
    breakeven_yield_t_ha: s.price_per_t > 0 ? r(costHa / s.price_per_t) : null,
    breakeven_price_per_t: s.yield_t_ha > 0 ? r(costHa / s.yield_t_ha) : null,
    cost_breakdown_per_ha: Object.fromEntries(COST_CATEGORIES.map((c) => [c, r(Number(s.costs_per_ha[c] || 0))])),
  };
}

/** Sensitivity of gross margin to ±pct changes in yield and price (a 3x3 grid). */
export function sensitivity(s: ScenarioInput, pct = 20) {
  const steps = [-pct, 0, pct];
  return steps.map((dy) => ({
    yield_change_pct: dy,
    by_price_change: steps.map((dp) => ({ price_change_pct: dp,
      gross_margin_per_ha: grossMargin({ ...s, yield_t_ha: s.yield_t_ha * (1 + dy / 100), price_per_t: s.price_per_t * (1 + dp / 100) }).gross_margin_per_ha })),
  }));
}
