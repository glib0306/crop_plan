import * as request from 'supertest';
import { distributeSolution, PRESETS, SALTS, solveRecipe } from '../../shared/nutrientSolution';
import { createApp } from '../src/app';

const pct = (code: string, el: string) => (SALTS.find((s) => s.code === code)!.frac as any)[el] * 100;

describe('salt compositions from formulas', () => {
  test('standard textbook analyses', () => {
    expect(pct('KN', 'K')).toBeCloseTo(38.67, 1); expect(pct('KN', 'N')).toBeCloseTo(13.85, 1);
    expect(pct('MKP', 'P')).toBeCloseTo(22.76, 1); expect(pct('MKP', 'K')).toBeCloseTo(28.73, 1);
    expect(pct('MGS', 'Mg')).toBeCloseTo(9.86, 1); expect(pct('MGS', 'S')).toBeCloseTo(13.01, 1);
    expect(pct('SOP', 'K')).toBeCloseTo(44.87, 1); expect(pct('BO', 'B')).toBeCloseTo(17.48, 1);
  });
  test('Hoagland No. 1 preset matches its mmol/L definition', () => {
    const h = PRESETS.find((p) => p.code === 'hoagland1')!.targets;
    expect(h.N).toBeCloseTo(210, 0); expect(h.P).toBeCloseTo(31, 0); expect(h.K).toBeCloseTo(235, 0);
    expect(h.Ca).toBeCloseTo(200, 0); expect(h.Mg).toBeCloseTo(48.6, 0); expect(h.S).toBeCloseTo(64.1, 0);
  });
});

describe('recipe solver', () => {
  test('meets Ca, P, Mg and K exactly and keeps the solution electrically balanced', () => {
    const r = solveRecipe(PRESETS[0].targets, {}, { reservoir_l: 500, concentration_factor: 100, stock_tank_l: 100 });
    for (const el of ['Ca', 'P', 'Mg', 'K', 'Fe', 'B']) expect(r.supplied[el as 'K']).toBeCloseTo(r.targets[el as 'K']!, 1);
    expect(Math.abs(r.ion_balance_pct)).toBeLessThan(3);
    expect(r.ec_estimate_ms_cm).toBeGreaterThan(1.8); expect(r.ec_estimate_ms_cm).toBeLessThan(2.4); // full Hoagland ≈ 2 mS/cm
    const can = r.lines.find((l) => l.code === 'CAN')!;
    expect(can.g_per_1000l).toBeCloseTo(200.4 / 0.19, 0);       // Ca target / 19 % Ca
    expect(can.kg_per_tank).toBeCloseTo((can.g_per_1000l * 100 * 100) / 1e6, 3);
    expect(can.g_reservoir).toBeCloseTo(can.g_per_1000l / 2, 0);
    expect(can.tank).toBe('A');
    expect(r.lines.filter((l) => /^(MKP|MGS|SOP)$/.test(l.code)).every((l) => l.tank === 'B')).toBe(true); // no Ca with SO4/PO4
  });
  test('source water is subtracted and bicarbonate is neutralised with nitric acid', () => {
    const r = solveRecipe({ N: 150, Ca: 120, Mg: 40, K: 200, P: 40 }, { Ca: 40, Mg: 10, HCO3: 183.05 }, { acid: 'nitric' });
    // 183.05 mg/L HCO3 = 3.0 meq/L; neutralise 2.5 meq/L: 2.5 mol per 1000 L / (1.24 × 0.38 / 63.012 mol/mL) = 334.3 mL
    expect(r.acid!.ml_per_1000l).toBeCloseTo(334.3, 0);
    expect(r.acid!.adds.N).toBeCloseTo(35, 0);
    expect(r.lines.find((l) => l.code === 'CAN')!.g_per_1000l).toBeCloseTo(80 / 0.19, 0);
    expect(r.supplied.Ca).toBeCloseTo(120, 1);
  });
  test('stock solubility and bad targets are reported', () => {
    const r = solveRecipe({ K: 400, P: 10 }, {}, { concentration_factor: 200 });
    expect(r.warnings.join(' ')).toMatch(/Potassium sulphate.*solubility/);
    expect(() => solveRecipe({ N: -1 })).toThrow(RangeError);
    expect(() => solveRecipe({ N: 100 }, {}, { concentration_factor: 1000 })).toThrow(/concentration/);
  });
});

describe('vertical distribution', () => {
  const shelves = [0.3, 0.8, 1.3, 1.8].map((h, i) => ({ id: i, rack: 'R1', level: i + 1, height_m: h, area_m2: 2, crop: 'Lettuce' }));
  test('demand, flow per event and delivery by height', () => {
    const d = distributeSolution(shelves, { uptake_l_m2_day: 3, events_per_day: 6, event_min: 10, supply_head_m: 5.3, runoff_pct: 20, reservoir_l: 200, g_per_1000l: [{ name: 'KNO3', g: 500 }] });
    const s1 = d.shelves[0];
    expect(s1.uptake_l_day).toBe(6); expect(s1.supply_l_day).toBe(7.2); expect(s1.per_event_l).toBe(1.2); expect(s1.design_flow_l_min).toBe(0.12);
    expect(s1.delivered_pct).toBe(100);
    expect(d.shelves[3].delivered_pct).toBeCloseTo(Math.sqrt(3.5 / 5) * 100, 1); // non-compensating: (h/h_ref)^0.5
    expect(d.totals!.delivery_variation_pct).toBeGreaterThan(10);
    expect(d.warnings.join(' ')).toMatch(/pressure-compensating/);
    expect(d.totals!.reservoir_days).toBeCloseTo((200 * 0.8) / 24, 1);
    expect(d.totals!.salts_per_day_g[0].g).toBe(12); // 24 L × 500 g/1000 L
  });
  test('pressure-compensating emitters deliver evenly; unplanted shelves are skipped', () => {
    const d = distributeSolution([...shelves, { id: 9, rack: 'R1', level: 5, height_m: 2.3, area_m2: 2, crop: null }],
      { uptake_l_m2_day: 3, events_per_day: 6, event_min: 10, supply_head_m: 5.3, emitter_exponent: 0 });
    expect(d.totals!.delivery_variation_pct).toBe(0);
    expect(d.shelves.length).toBe(4);
    expect(d.warnings.join(' ')).toMatch(/without a crop/);
  });
});

describe('nutrient-solution endpoints need a session', () => {
  const app = createApp();
  test.each([
    ['get', '/api/v1/nutrient-solutions/presets'], ['post', '/api/v1/nutrient-solutions/calculate'], ['get', '/api/v1/nutrient-solutions?subject_type=hydroponic_system&subject_id=1'],
    ['post', '/api/v1/nutrient-solutions'], ['put', '/api/v1/nutrient-solutions/1/status'], ['delete', '/api/v1/nutrient-solutions/1'],
    ['get', '/api/v1/nutrient-solutions/distribution/vertical/1'], ['get', '/api/v1/nutrient-solutions/reservoir/hydroponic/1'], ['post', '/api/v1/imports/xlsx'],
    ['post', '/api/v1/gis/analysis'], ['put', '/api/v1/farms/1/fields/2'], ['get', '/api/v1/farms/1/land-utilization'], ['post', '/api/v1/layouts/1/export-record'],
  ])('%s %s -> 401', async (method, url) => {
    const r = await (request(app) as any)[method](url).send({});
    expect(r.status).toBe(401);
  });
});
