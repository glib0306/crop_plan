import { pumpEnergyCost, seedCost } from '../src/lib/costs';
import { dli, lightingSummary } from '../src/lib/lighting';
import { orchardLayout, pollinationCheck } from '../src/lib/orchard';
import { checkPump } from '../src/lib/pumpCheck';

describe('lighting', () => {
  test('DLI = PPFD x hours x 0.0036', () => {
    expect(dli(250, 16)).toBeCloseTo(14.4, 6); // 250 µmol/m²/s for 16 h
  });
  test('summary averages PPFD over one area and sums power and energy', () => {
    const s = lightingSummary([{ label: 'shelf', area_m2: 1.44, fixtures: [
      { power_w: 100, ppfd: 240, photoperiod_h: 16 }, { power_w: 100, ppfd: 260, photoperiod_h: 16 }] }]);
    expect(s.groups[0].ppfd_umol_m2_s).toBe(250);
    expect(s.groups[0].dli_mol_m2_day).toBeCloseTo(14.4, 2);
    expect(s.groups[0].kwh_per_day).toBeCloseTo(3.2, 6);
    expect(s.groups[0].power_density_w_m2).toBeCloseTo(138.9, 1);
    expect(s.totals.kwh_per_year).toBe(1168);
  });
});

describe('costs', () => {
  test('seed cost from population and thousand-seed weight', () => {
    // maize 66 667 plants/ha, 1 seed/hill, 90% germination, TSW 300 g -> 22.222 kg/ha
    const c = seedCost({ area_ha: 2, price_per_kg: 5, plants_per_ha: 66667, seeds_per_hill: 1, germination_pct: 90, thousand_seed_weight_g: 300 });
    expect(c.seed_kg_per_ha).toBeCloseTo(22.222, 3);
    expect(c.total_seed_kg).toBeCloseTo(44.445, 2);
    expect(c.cost).toBeCloseTo(222.22, 1);
  });
  test('seed cost from a given seed rate with waste', () => {
    expect(seedCost({ area_ha: 1, price_per_kg: 2, seed_rate_kg_ha: 100, waste_pct: 10 }).cost).toBeCloseTo(220, 6);
  });
  test('pump energy from duty point: 36 m³/h at 40 m, 60% -> 6.536 kW', () => {
    const e = pumpEnergyCost({ flow_m3_h: 36, head_m: 40, efficiency_pct: 60, hours_per_irrigation: 2, irrigations: 10, tariff_per_kwh: 0.1 });
    expect(e.power_kw).toBeCloseTo(6.536, 3);
    expect(e.energy_kwh).toBeCloseTo(130.7, 1);
    expect(e.water_m3).toBe(720);
  });
  test('rejects missing inputs', () => {
    expect(() => seedCost({ area_ha: 1, price_per_kg: 1 })).toThrow(RangeError);
    expect(() => pumpEnergyCost({ hours_per_irrigation: 1, irrigations: 1, tariff_per_kwh: 1 })).toThrow(RangeError);
  });
});

describe('pump check', () => {
  test('rated point covers a duty below it', () => {
    const c = checkPump({ rated_flow_m3_h: 20, rated_head_m: 40 }, { flow_m3_h: 15, required_head_m: 38 });
    // H(15) = 48 - (8/400) * 225 = 43.5 m
    expect(c.head_at_duty_m).toBeCloseTo(43.5, 6);
    expect(c.adequate).toBe(true);
  });
  test('too little head or too much flow fails', () => {
    expect(checkPump({ rated_flow_m3_h: 20, rated_head_m: 40 }, { flow_m3_h: 20, required_head_m: 45 }).adequate).toBe(false);
    expect(checkPump({ rated_flow_m3_h: 20, rated_head_m: 40 }, { flow_m3_h: 30, required_head_m: 10 }).adequate).toBe(false);
  });
  test('no rating gives unknown', () => {
    expect(checkPump({ rated_flow_m3_h: null, rated_head_m: 30 }, { flow_m3_h: 1, required_head_m: 1 }).adequate).toBeNull();
  });
});

describe('orchard orientation and pollination', () => {
  const base = { width: 100, length: 100, row_spacing: 5, tree_spacing: 4, system: 'rectangular' as const };
  test('bearing 0 keeps the original layout', () => {
    const a = orchardLayout(base), b = orchardLayout({ ...base, row_bearing_deg: 0 });
    expect(b.trees).toBe(a.trees);
    expect(a.trees).toBe(21 * 26);
  });
  test('bearing 90 turns the rows east-west with the same density on a square block', () => {
    const o = orchardLayout({ ...base, row_bearing_deg: 90 });
    expect(o.row_bearing_deg).toBe(90);
    // rows now run E-W: trees in one row share y
    const t = o.document.objects.filter((x) => x.id.startsWith('tree-r1-'));
    const ys = new Set(t.map((x) => Math.round((x.y + x.l / 2) * 100)));
    expect(ys.size).toBe(1);
    expect(o.trees).toBe(21 * 26);
  });
  test('a 30° block keeps every tree inside the plantable area', () => {
    const o = orchardLayout({ ...base, headland: 6, border: 3, row_bearing_deg: 30 });
    for (const x of o.document.objects) {
      const cx = x.x + x.w / 2, cy = x.y + x.l / 2;
      expect(cx).toBeGreaterThanOrEqual(3 - 1e-6); expect(cx).toBeLessThanOrEqual(97 + 1e-6);
      expect(cy).toBeGreaterThanOrEqual(6 - 1e-6); expect(cy).toBeLessThanOrEqual(94 + 1e-6);
    }
    // density within 10% of the design density on the plantable area
    expect(o.trees / (94 * 88 / 10000)).toBeGreaterThan(0.9 * o.density_trees_per_ha);
    expect(new Set(o.document.objects.map((x) => x.id)).size).toBe(o.trees);
  });
  test('pollination rule', () => {
    expect(pollinationCheck({ name: 'Gala', pollination_group: '4' }, { name: 'Fuji', pollination_group: '4' }).compatible).toBe(true);
    expect(pollinationCheck({ name: 'A', pollination_group: '2' }, { name: 'B', pollination_group: '5' }).compatible).toBe(false);
    expect(pollinationCheck({ name: 'Bing', pollination_group: 'III/4' }, { name: 'Lambert', pollination_group: 'III/4' }).compatible).toBe(false);
    expect(pollinationCheck({ name: 'Bing', pollination_group: 'III/4' }, { name: 'Van', pollination_group: 'II/4' }).compatible).toBe(true);
    expect(pollinationCheck({ name: 'Stella', pollination_group: 'SC/4' }, { name: 'Stella', pollination_group: 'SC/4' }).compatible).toBe(true);
    expect(pollinationCheck({ name: 'X', pollination_group: '3' }, { name: 'X', pollination_group: '3' }).compatible).toBe(false);
    expect(pollinationCheck({ name: 'X' }, { name: 'Y' }).compatible).toBeNull();
  });
});
