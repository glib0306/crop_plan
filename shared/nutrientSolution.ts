/**
 * Nutrient solution management for hydroponic and vertical systems (FR-014 "nutrient
 * management", FR-016 "nutrient distribution"). Shared by the API and the browser.
 *
 * Recipe solver (classic sequential method used for single-salt recipes):
 *   targets (mg/L of element) − source water
 *   1. acid neutralises bicarbonate down to a residual (nitric or phosphoric; adds N or P)
 *   2. Ca  ← calcium nitrate (also N as NO3 and a little NH4)
 *   3. P   ← monopotassium phosphate (also K)
 *   4. Mg  ← magnesium sulphate (also S)
 *   5. N   ← potassium nitrate (also K), capped so K is not exceeded
 *   6. K   ← potassium sulphate (also S)
 *   7. micronutrients from single salts / Fe chelate
 * What cannot be met without overshooting another element is reported as a deviation.
 * grams of salt per 1000 L = (mg/L wanted) / (mass fraction of the element).
 *
 * EC estimate: EC (mS/cm) ≈ Σ cations (meq/L) / 10, the usual rule for nutrient solutions
 * (Sonneveld & Voogt, Plant Nutrition of Greenhouse Crops, 2009). It is an estimate;
 * calibrate with a meter.
 */

// ------------------------------------------------------------------ chemistry
const AW: Record<string, number> = { H: 1.008, B: 10.81, C: 12.011, N: 14.007, O: 15.999, Na: 22.99, Mg: 24.305, P: 30.974, S: 32.06, K: 39.098,
  Ca: 40.078, Mn: 54.938, Fe: 55.845, Cu: 63.546, Zn: 65.38, Mo: 95.95 };
const mass = (f: Record<string, number>) => Object.entries(f).reduce((s, [el, n]) => s + AW[el] * n, 0);

export type Element = 'N' | 'P' | 'K' | 'Ca' | 'Mg' | 'S' | 'Fe' | 'Mn' | 'Zn' | 'B' | 'Cu' | 'Mo';
export const MACROS: Element[] = ['N', 'P', 'K', 'Ca', 'Mg', 'S'];
export const MICROS: Element[] = ['Fe', 'Mn', 'Zn', 'B', 'Cu', 'Mo'];

export interface Salt {
  code: string; name: string; formula: string; tank: 'A' | 'B';
  /** mass fraction of each element (N split into NO3-N and NH4-N as 'N' plus nh4 share) */
  frac: Partial<Record<Element, number>>;
  nh4_n?: number;           // mass fraction of N that is ammonium
  solubility_g_l?: number;  // approximate, in water at 20 °C
  basis: string;
}

function fromFormula(code: string, name: string, formula: string, atoms: Record<string, number>, tank: 'A' | 'B', solubility?: number, nh4Atoms = 0): Salt {
  const M = mass(atoms);
  const frac: Partial<Record<Element, number>> = {};
  for (const el of [...MACROS, ...MICROS]) if (atoms[el]) frac[el] = (AW[el] * atoms[el]) / M;
  return { code, name, formula, tank, frac, nh4_n: nh4Atoms ? (AW.N * nh4Atoms) / M : 0, solubility_g_l: solubility, basis: `formula mass ${M.toFixed(2)} g/mol` };
}

/** Single salts. Fertiliser-grade calcium nitrate and Fe chelate use typical label analyses: enter your own product's label in `overrides`. */
export const SALTS: Salt[] = [
  { code: 'CAN', name: 'Calcium nitrate (fertiliser grade)', formula: '5Ca(NO3)2·NH4NO3·10H2O', tank: 'A', frac: { N: 0.155, Ca: 0.19 }, nh4_n: 0.011, solubility_g_l: 1200, basis: 'typical label: 15.5% N (1.1% NH4-N), 19% Ca' },
  fromFormula('KN', 'Potassium nitrate', 'KNO3', { K: 1, N: 1, O: 3 }, 'A', 316),
  fromFormula('MKP', 'Monopotassium phosphate', 'KH2PO4', { K: 1, H: 2, P: 1, O: 4 }, 'B', 226),
  fromFormula('MGS', 'Magnesium sulphate heptahydrate', 'MgSO4·7H2O', { Mg: 1, S: 1, O: 11, H: 14 }, 'B', 710),
  fromFormula('SOP', 'Potassium sulphate', 'K2SO4', { K: 2, S: 1, O: 4 }, 'B', 111),
  { code: 'FE', name: 'Iron chelate Fe-EDTA', formula: 'Fe-EDTA', tank: 'A', frac: { Fe: 0.13 }, basis: 'typical label: 13% Fe (use Fe-DTPA above pH 6.5)' },
  fromFormula('MN', 'Manganese sulphate monohydrate', 'MnSO4·H2O', { Mn: 1, S: 1, O: 5, H: 2 }, 'B'),
  fromFormula('ZN', 'Zinc sulphate heptahydrate', 'ZnSO4·7H2O', { Zn: 1, S: 1, O: 11, H: 14 }, 'B'),
  fromFormula('BO', 'Boric acid', 'H3BO3', { H: 3, B: 1, O: 3 }, 'B'),
  fromFormula('CU', 'Copper sulphate pentahydrate', 'CuSO4·5H2O', { Cu: 1, S: 1, O: 9, H: 10 }, 'B'),
  fromFormula('MO', 'Sodium molybdate dihydrate', 'Na2MoO4·2H2O', { Na: 2, Mo: 1, O: 6, H: 4 }, 'B'),
];
const salt = (code: string, overrides?: Record<string, Partial<Record<Element, number>>>) => {
  const s = SALTS.find((x) => x.code === code)!;
  return overrides && overrides[code] ? { ...s, frac: { ...s.frac, ...overrides[code] }, basis: 'user label analysis' } : s;
};

// ------------------------------------------------------------------ presets
export type Targets = Partial<Record<Element, number>>;

/** Elements (mg/L) of a solution given in mmol/L of salts: keeps presets traceable to their source. */
function fromMmol(mm: { KH2PO4?: number; NH4H2PO4?: number; KNO3?: number; CaNO3?: number; MgSO4?: number }): Targets {
  const n = ((mm.KNO3 || 0) + 2 * (mm.CaNO3 || 0) + (mm.NH4H2PO4 || 0)) * AW.N;
  const p = ((mm.KH2PO4 || 0) + (mm.NH4H2PO4 || 0)) * AW.P;
  const k = ((mm.KH2PO4 || 0) + (mm.KNO3 || 0)) * AW.K;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return { N: r1(n), P: r1(p), K: r1(k), Ca: r1((mm.CaNO3 || 0) * AW.Ca), Mg: r1((mm.MgSO4 || 0) * AW.Mg), S: r1((mm.MgSO4 || 0) * AW.S) };
}
const HOAGLAND_MICROS: Targets = { Fe: 2.5, Mn: 0.5, Zn: 0.05, B: 0.5, Cu: 0.02, Mo: 0.01 };

export const PRESETS: { code: string; name: string; source: string; targets: Targets }[] = [
  { code: 'hoagland1', name: 'Hoagland No. 1 (full strength)', source: 'Hoagland & Arnon (1950): 1 KH2PO4, 5 KNO3, 5 Ca(NO3)2, 2 MgSO4 mmol/L; Fe set to 2.5 mg/L as chelate',
    targets: { ...fromMmol({ KH2PO4: 1, KNO3: 5, CaNO3: 5, MgSO4: 2 }), ...HOAGLAND_MICROS } },
  { code: 'hoagland2', name: 'Hoagland No. 2 (full strength)', source: 'Hoagland & Arnon (1950): 1 NH4H2PO4, 6 KNO3, 4 Ca(NO3)2, 2 MgSO4 mmol/L; Fe 2.5 mg/L',
    targets: { ...fromMmol({ NH4H2PO4: 1, KNO3: 6, CaNO3: 4, MgSO4: 2 }), ...HOAGLAND_MICROS } },
  { code: 'hoagland2_half', name: 'Hoagland No. 2, half strength (leafy greens, seedlings)', source: 'half of Hoagland No. 2, a common starting point for lettuce and herbs; tune with EC readings',
    targets: Object.fromEntries(Object.entries({ ...fromMmol({ NH4H2PO4: 1, KNO3: 6, CaNO3: 4, MgSO4: 2 }), ...HOAGLAND_MICROS }).map(([k, v]) => [k, Math.round((v as number) * 50) / 100])) as Targets },
];

// ------------------------------------------------------------------ solver
export interface WaterAnalysis { N?: number; P?: number; K?: number; Ca?: number; Mg?: number; S?: number; Na?: number; Cl?: number; HCO3?: number; Fe?: number; Mn?: number; Zn?: number; B?: number; Cu?: number; Mo?: number }

export interface RecipeOptions {
  /** neutralise bicarbonate with this acid, leaving `hco3_residual_meq` (default 0.5 meq/L) */
  acid?: 'nitric' | 'phosphoric' | 'none';
  acid_strength_pct?: number;   // w/w, default nitric 38 %, phosphoric 75 %
  acid_density?: number;        // g/mL, default nitric 1.24, phosphoric 1.58
  hco3_residual_meq?: number;
  concentration_factor?: number; // stock strength, default 100×
  stock_tank_l?: number;         // each of tank A and B, default 100 L
  reservoir_l?: number;          // working solution volume
  /** element mass fractions from the user's product labels, by salt code */
  overrides?: Record<string, Partial<Record<Element, number>>>;
}

export interface RecipeLine { code: string; name: string; formula: string; tank: 'A' | 'B'; g_per_1000l: number; kg_per_tank: number | null; g_reservoir: number | null; stock_g_l: number | null; solubility_g_l: number | null; basis: string }
export interface RecipeResult {
  lines: RecipeLine[];
  acid: { name: string; ml_per_1000l: number; ml_reservoir: number | null; adds: Targets; note: string } | null;
  targets: Targets; supplied: Targets; from_water: Targets; deviation: Partial<Record<Element, number>>;
  nh4_share_pct: number;
  ec_estimate_ms_cm: number; cations_meq: number; anions_meq: number; ion_balance_pct: number;
  warnings: string[]; method: string;
}

const r = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function solveRecipe(targetsIn: Targets, water: WaterAnalysis = {}, opt: RecipeOptions = {}): RecipeResult {
  const warnings: string[] = [];
  const targets: Targets = {};
  for (const el of [...MACROS, ...MICROS]) {
    const v = Number(targetsIn[el] || 0);
    if (!(v >= 0) || v > 2000) throw new RangeError(`target ${el} must be between 0 and 2000 mg/L`);
    targets[el] = v;
  }
  for (const [k, v] of Object.entries(water)) if (v != null && !(Number(v) >= 0 && Number(v) < 5000)) throw new RangeError(`water ${k} must be between 0 and 5000 mg/L`);
  const F = opt.concentration_factor || 100, tankL = opt.stock_tank_l || 100;
  if (!(F >= 1 && F <= 500)) throw new RangeError('concentration factor must be 1–500');
  const need: Record<string, number> = {};
  for (const el of [...MACROS, ...MICROS]) need[el] = Math.max(0, (targets[el] || 0) - Number((water as any)[el] || 0));
  for (const el of [...MACROS, ...MICROS]) if (Number((water as any)[el] || 0) > (targets[el] || 0) * 1.1 && (targets[el] || 0) > 0) warnings.push(`source water already has more ${el} (${(water as any)[el]} mg/L) than the target`);

  const grams: Record<string, number> = {};
  const supplied: Record<string, number> = {};
  const add = (code: string, g: number) => {
    if (!(g > 0)) return;
    const s = salt(code, opt.overrides);
    grams[code] = (grams[code] || 0) + g;
    for (const [el, f] of Object.entries(s.frac)) supplied[el] = (supplied[el] || 0) + g * (f as number); // g/1000 L × fraction = mg/L
    if (s.nh4_n) supplied.NH4 = (supplied.NH4 || 0) + g * s.nh4_n;
  };

  // 1. acid for bicarbonate
  let acid: RecipeResult['acid'] = null;
  const hco3Meq = Number(water.HCO3 || 0) / 61.017;
  const residual = opt.hco3_residual_meq != null ? opt.hco3_residual_meq : 0.5;
  const kind = opt.acid || (hco3Meq > residual ? 'nitric' : 'none');
  if (kind !== 'none' && hco3Meq > residual) {
    const meq = hco3Meq - residual; // meq/L of H+ needed (both acids taken as monoprotic at pH 5.5–6)
    const nitric = kind === 'nitric';
    const pct = (opt.acid_strength_pct || (nitric ? 38 : 75)) / 100, dens = opt.acid_density || (nitric ? 1.24 : 1.58);
    const molPerMl = (dens * pct) / (nitric ? 63.012 : 97.994);
    const ml = (meq / 1000) * 1000 / molPerMl; // mol per 1000 L = meq/L × 1000 L / 1000
    const adds: Targets = nitric ? { N: r(meq * AW.N, 1) } : { P: r(meq * AW.P, 1) };
    for (const [el, v] of Object.entries(adds)) supplied[el] = (supplied[el] || 0) + (v as number);
    acid = { name: nitric ? `Nitric acid ${Math.round(pct * 100)}%` : `Phosphoric acid ${Math.round(pct * 100)}%`, ml_per_1000l: r(ml, 1),
      ml_reservoir: opt.reservoir_l ? r((ml * opt.reservoir_l) / 1000, 1) : null, adds,
      note: `neutralises ${r(meq, 2)} meq/L of bicarbonate, leaving ${residual} meq/L as pH buffer. Dose into the water, never into a stock tank; always add acid to water.` };
  }
  const left = (el: string) => Math.max(0, need[el] - (supplied[el] || 0));
  const g = (code: string, el: Element) => { const f = salt(code, opt.overrides).frac[el]!; return left(el) / f; };

  // 2–6 macros
  add('CAN', g('CAN', 'Ca'));
  add('MKP', g('MKP', 'P'));
  add('MGS', g('MGS', 'Mg'));
  const kn = salt('KN', opt.overrides);
  const gKnForN = left('N') / kn.frac.N!, gKnForK = left('K') / kn.frac.K!;
  if (gKnForN > gKnForK + 1e-9 && left('N') > 0.5) warnings.push(`N short by about ${r(left('N') - gKnForK * kn.frac.N!, 0)} mg/L without exceeding K: raise Ca or use ammonium/magnesium nitrate`);
  add('KN', Math.min(gKnForN, gKnForK));
  add('SOP', g('SOP', 'K'));
  // 7 micros
  add('FE', g('FE', 'Fe')); add('MN', g('MN', 'Mn')); add('ZN', g('ZN', 'Zn')); add('BO', g('BO', 'B')); add('CU', g('CU', 'Cu')); add('MO', g('MO', 'Mo'));

  const fromWater: Targets = {}, total: Targets = {}, deviation: Partial<Record<Element, number>> = {};
  for (const el of [...MACROS, ...MICROS]) {
    fromWater[el] = r(Number((water as any)[el] || 0), 3);
    total[el] = r((supplied[el] || 0) + Number((water as any)[el] || 0), 3);
    const t = targets[el] || 0;
    if (t > 0) { const d = r((((total[el] as number) - t) / t) * 100, 1); if (Math.abs(d) >= 5) deviation[el] = d; }
    else if ((total[el] as number) > 0.01 && MACROS.indexOf(el) >= 0) deviation[el] = 100;
  }
  for (const [el, d] of Object.entries(deviation)) if (Math.abs(d as number) >= 15) warnings.push(`${el} ends ${(d as number) > 0 ? 'above' : 'below'} target by ${Math.abs(d as number)}%${el === 'S' && (d as number) > 0 ? ' (sulphate excess is usually tolerated; it comes from balancing K and Mg)' : ''}`);

  const nh4 = supplied.NH4 || 0;
  const nTot = total.N || 0;
  const nh4Share = nTot > 0 ? r((nh4 / nTot) * 100, 1) : 0;
  if (nh4Share > 15) warnings.push(`ammonium is ${nh4Share}% of N; keep it below about 10–15% in recirculating systems`);

  // ion balance and EC estimate (meq/L)
  const cat = (total.K || 0) / AW.K + (2 * (total.Ca || 0)) / AW.Ca + (2 * (total.Mg || 0)) / AW.Mg + nh4 / AW.N + Number(water.Na || 0) / AW.Na;
  const an = (nTot - nh4) / AW.N + (total.P || 0) / AW.P + (2 * (total.S || 0)) / AW.S + Number(water.Cl || 0) / 35.45 + Math.min(hco3Meq, residual);
  const ec = cat / 10;
  const balance = cat + an > 0 ? r(((cat - an) / ((cat + an) / 2)) * 100, 1) : 0;
  if (Number(water.Na || 0) > 50) warnings.push(`source water sodium ${water.Na} mg/L is high for recirculation; plan for periodic drain-to-waste`);

  const lines: RecipeLine[] = Object.entries(grams).map(([code, gg]) => {
    const s = salt(code, opt.overrides);
    const stock = (gg * F) / 1000; // g per L of stock
    if (s.solubility_g_l && stock > s.solubility_g_l * 0.8) warnings.push(`${s.name}: ${r(stock, 0)} g/L in the ${F}× stock is near or above its solubility (~${s.solubility_g_l} g/L at 20 °C); lower the concentration factor or enlarge the tank`);
    return { code, name: s.name, formula: s.formula, tank: s.tank, g_per_1000l: r(gg, 2), kg_per_tank: r((gg * F * tankL) / 1e6, 3), g_reservoir: opt.reservoir_l ? r((gg * opt.reservoir_l) / 1000, 1) : null,
      stock_g_l: r(stock, 1), solubility_g_l: s.solubility_g_l || null, basis: s.basis };
  }).sort((a, b) => (a.tank === b.tank ? b.g_per_1000l - a.g_per_1000l : a.tank < b.tank ? -1 : 1));
  const tankTotal = (t: 'A' | 'B') => lines.filter((l) => l.tank === t).reduce((s, l) => s + (l.stock_g_l || 0), 0);
  for (const t of ['A', 'B'] as const) if (tankTotal(t) > 600) warnings.push(`tank ${t} holds ${r(tankTotal(t), 0)} g/L in total; mixed salts dissolve less than single salts, so check for undissolved residue`);

  return {
    lines, acid, targets, supplied: total, from_water: fromWater, deviation,
    nh4_share_pct: nh4Share, ec_estimate_ms_cm: r(ec, 2), cations_meq: r(cat, 2), anions_meq: r(an, 2), ion_balance_pct: balance,
    warnings,
    method: `Sequential single-salt solver; stock ${F}× in tanks of ${tankL} L (A: calcium nitrate, potassium nitrate, Fe chelate; B: phosphate, sulphates, micronutrients, so calcium never meets sulphate or phosphate in concentrate). EC ≈ Σcations meq/L ÷ 10.`,
  };
}

// ------------------------------------------------------------------ distribution (vertical / multi-tier)
export interface ShelfInput { id: string | number; rack: string; level: number; height_m: number; area_m2: number; crop?: string | null; plants?: number | null }
export interface DistributionOptions {
  uptake_l_m2_day: number;      // water (solution) uptake per m² of growing area per day
  events_per_day: number;       // irrigation / flood events
  event_min: number;            // duration of one event
  supply_head_m: number;        // pressure head at floor level in the riser while running
  emitter_exponent?: number;    // q ∝ h^x: 0.5 orifice / non-compensating, ~0 pressure-compensating
  runoff_pct?: number;          // extra supply that drains back (recirculated), default 20 %
  reservoir_l?: number;
  g_per_1000l?: { name: string; g: number }[];
}

export function distributeSolution(shelves: ShelfInput[], o: DistributionOptions) {
  const warnings: string[] = [];
  if (!(o.uptake_l_m2_day > 0 && o.uptake_l_m2_day < 50)) throw new RangeError('uptake must be 0–50 L/m²/day');
  if (!(o.events_per_day >= 1 && o.events_per_day <= 96)) throw new RangeError('events per day must be 1–96');
  if (!(o.event_min > 0 && o.event_min <= 240)) throw new RangeError('event duration must be 0–240 min');
  if (!(o.supply_head_m > 0 && o.supply_head_m < 200)) throw new RangeError('supply head must be 0–200 m');
  const x = o.emitter_exponent != null ? o.emitter_exponent : 0.5;
  const runoff = (o.runoff_pct != null ? o.runoff_pct : 20) / 100;
  const used = shelves.filter((s) => s.crop && s.area_m2 > 0);
  if (used.length < shelves.length) warnings.push(`${shelves.length - used.length} shelf/shelves without a crop or area are not irrigated in this plan`);
  if (!used.length) return { shelves: [], racks: [], totals: null, warnings: [...warnings, 'assign crops to shelves first'], method: '' };
  const hRef = o.supply_head_m - Math.min(...used.map((s) => s.height_m)); // design point: lowest planted shelf
  const rows = used.map((s) => {
    const daily = s.area_m2 * o.uptake_l_m2_day;
    const supplyDaily = daily * (1 + runoff);
    const perEvent = supplyDaily / o.events_per_day;
    const designFlow = perEvent / o.event_min; // L/min
    const head = o.supply_head_m - s.height_m;
    const factor = head > 0 ? Math.pow(head / hRef, x) : 0;
    return { id: s.id, rack: s.rack, level: s.level, crop: s.crop, area_m2: r(s.area_m2, 2), height_m: r(s.height_m, 2), uptake_l_day: r(daily, 1), supply_l_day: r(supplyDaily, 1),
      per_event_l: r(perEvent, 2), design_flow_l_min: r(designFlow, 3), head_m: r(head, 2), delivered_pct: r(factor * 100, 1) };
  });
  const top = rows.filter((x2) => x2.head_m <= 0);
  if (top.length) warnings.push(`${top.length} shelf/shelves sit at or above the supply head: no flow; raise the pump head or use a booster`);
  const pcts = rows.filter((x2) => x2.head_m > 0).map((x2) => x2.delivered_pct);
  const variation = pcts.length ? r(Math.max(...pcts) - Math.min(...pcts), 1) : 0;
  if (variation > 10) warnings.push(`delivery varies by ${variation}% between the lowest and highest shelves; use pressure-compensating emitters or per-level flow regulators`);
  const racks = Array.from(new Set(rows.map((x2) => x2.rack))).map((rk) => {
    const rr = rows.filter((x2) => x2.rack === rk);
    return { rack: rk, shelves: rr.length, supply_l_day: r(rr.reduce((t, x2) => t + x2.supply_l_day, 0), 1), flow_l_min: r(rr.reduce((t, x2) => t + x2.design_flow_l_min, 0), 2) };
  });
  const uptake = rows.reduce((t, x2) => t + x2.uptake_l_day, 0), supply = rows.reduce((t, x2) => t + x2.supply_l_day, 0);
  const allFlow = rows.reduce((t, x2) => t + x2.design_flow_l_min, 0), maxRack = Math.max(...racks.map((k) => k.flow_l_min));
  const totals = {
    shelves: rows.length, area_m2: r(rows.reduce((t, x2) => t + x2.area_m2, 0), 1), uptake_l_day: r(uptake, 1), supply_l_day: r(supply, 1),
    pump_flow_all_racks_l_min: r(allFlow, 2), pump_flow_one_rack_at_a_time_l_min: r(maxRack, 2), delivery_variation_pct: variation,
    reservoir_days: o.reservoir_l ? r(o.reservoir_l * 0.8 / uptake, 1) : null, // 20 % kept as pump suction margin
    salts_per_day_g: (o.g_per_1000l || []).map((s) => ({ name: s.name, g: r((s.g * uptake) / 1000, 1) })),
  };
  if (totals.reservoir_days != null && totals.reservoir_days < 1) warnings.push('the reservoir lasts less than a day of uptake; top up continuously or enlarge it');
  return { shelves: rows, racks, totals, warnings,
    method: `Daily uptake = area × ${o.uptake_l_m2_day} L/m²/day; supply adds ${Math.round(runoff * 100)}% recirculated runoff; flow per event = supply ÷ events ÷ duration. Delivered share = (head at shelf ÷ head at lowest shelf)^${x}. Nutrient use = uptake × recipe concentration.` };
}
