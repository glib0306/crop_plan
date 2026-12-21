/**
 * Nutrient-solution recipes (FR-014 nutrient management) and distribution planning for
 * multi-tier systems (FR-016 nutrient distribution). Recipes are plans: approving one
 * archives the previous approved recipe of the same system; nothing doses or pumps.
 */
import { Request, Router } from 'express';
import { distributeSolution, PRESETS, RecipeOptions, SALTS, solveRecipe, Targets, WaterAnalysis } from '../../../shared/nutrientSolution';
import { db, one, transaction } from '../db';
import { ah, badRequest, forbidden, idParam, notFound, validate } from '../http';
import { audit } from '../middleware/audit';
import { hasPermission } from '../middleware/auth';
import { getScoped } from './crud';

const SUBJECTS: Record<string, { table: string; module: string; entity: string }> = {
  hydroponic_system: { table: 'hydroponic_systems', module: 'hydroponics', entity: 'hydroponic system' },
  vertical_facility: { table: 'vertical_facilities', module: 'vertical', entity: 'vertical farm' },
  aquaponic_system: { table: 'aquaponic_systems', module: 'aquaponics', entity: 'aquaponic system' },
};
const ELEMENTS = ['N', 'P', 'K', 'Ca', 'Mg', 'S', 'Fe', 'Mn', 'Zn', 'B', 'Cu', 'Mo'];
const WATER = [...ELEMENTS, 'Na', 'Cl', 'HCO3'];

async function subjectOf(req: Request, type: unknown, id: unknown, action: string) {
  const s = SUBJECTS[String(type)];
  if (!s) throw badRequest(`subject_type must be one of ${Object.keys(SUBJECTS).join(', ')}`);
  if (!hasPermission(req.user, `${s.module}.${action}`)) throw forbidden(`needs ${s.module}.${action}`);
  const sid = Number(id);
  if (!Number.isInteger(sid) || sid < 1) throw badRequest('subject_id is required');
  return { def: s, row: await getScoped(req, s.table, sid, s.entity) };
}
const anyView = (req: Request) => {
  if (!Object.values(SUBJECTS).some((s) => hasPermission(req.user, `${s.module}.view`))) throw forbidden('needs hydroponics, vertical or aquaponics view permission');
};

/** Numbers-only maps; anything else is refused rather than stored. */
function numMap(v: any, keys: string[], label: string): Record<string, number> {
  if (v == null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw badRequest(`${label} must be an object`);
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) {
    if (keys.indexOf(k) < 0) throw badRequest(`${label}: unknown key ${k}`);
    if (x === null || x === '' || x === undefined) continue;
    const n = Number(x);
    if (!isFinite(n) || n < 0) throw badRequest(`${label}.${k} must be a number >= 0`);
    out[k] = n;
  }
  return out;
}
function cleanOptions(v: any): RecipeOptions {
  if (v == null) return {};
  const d = validate<any>(v, {
    acid: { type: 'string', enum: ['nitric', 'phosphoric', 'none'] }, acid_strength_pct: { type: 'number', min: 1, max: 100 },
    acid_density: { type: 'number', min: 1, max: 2.5 }, hco3_residual_meq: { type: 'number', min: 0, max: 5 },
    concentration_factor: { type: 'number', min: 1, max: 500 }, stock_tank_l: { type: 'number', min: 1, max: 100000 },
    reservoir_l: { type: 'number', min: 1, max: 10000000 }, overrides: { type: 'object' },
  });
  const o: RecipeOptions = {};
  for (const k of Object.keys(d)) if (d[k] != null && k !== 'overrides') (o as any)[k] = d[k];
  if (d.overrides) {
    o.overrides = {};
    for (const [code, fr] of Object.entries(d.overrides)) {
      if (!SALTS.some((s) => s.code === code)) throw badRequest(`overrides: unknown salt ${code}`);
      const m = numMap(fr, ELEMENTS, `overrides.${code}`);
      for (const x of Object.values(m)) if (x > 1) throw badRequest(`overrides.${code}: give mass fractions (0–1), e.g. 0.155 for 15.5%`);
      o.overrides[code] = m as any;
    }
  }
  return o;
}
function compute(body: any) {
  const targets = numMap(body && body.targets, ELEMENTS, 'targets') as Targets;
  if (!Object.keys(targets).length) throw badRequest('give at least one target element (mg/L)');
  const water = numMap(body && body.source_water, WATER, 'source_water') as WaterAnalysis;
  const options = cleanOptions(body && body.options);
  try { return { targets, water, options, result: solveRecipe(targets, water, options) }; } catch (e: any) { throw badRequest(e.message); }
}
const parse = (x: any) => ({ ...x, targets: JSON.parse(x.targets), source_water: x.source_water ? JSON.parse(x.source_water) : {},
  options: x.options ? JSON.parse(x.options) : {}, result: JSON.parse(x.result) });

const r = Router();

r.get('/presets', (req, res) => { anyView(req); res.json({ data: { presets: PRESETS, salts: SALTS.map(({ frac, ...s }) => ({ ...s, analysis_pct: Object.fromEntries(Object.entries(frac).map(([k, v]) => [k, Math.round((v as number) * 10000) / 100])) })) } }); });

r.post('/calculate', (req, res) => { anyView(req); res.json({ data: compute(req.body).result }); });

r.get('/', ah(async (req, res) => {
  const { row } = await subjectOf(req, req.query.subject_type, req.query.subject_id, 'view');
  const rows = await db.query<any[]>(`SELECT n.*, u.username AS approved_by_user FROM nutrient_solutions n LEFT JOIN users u ON u.id = n.approved_by
                                       WHERE n.subject_type = ? AND n.subject_id = ? ORDER BY FIELD(n.status, 'approved', 'draft', 'archived'), n.id DESC LIMIT 200`,
    [req.query.subject_type, row.id]);
  res.json({ data: rows.map(parse) });
}));

r.post('/', ah(async (req, res) => {
  const { def, row } = await subjectOf(req, req.body && req.body.subject_type, req.body && req.body.subject_id, 'create');
  const d = validate<any>(req.body, { name: { type: 'string', required: true }, preset: { type: 'string', maxLength: 64 }, growth_stage: { type: 'string', maxLength: 64 },
    notes: { type: 'string', maxLength: 2000 } });
  const c = compute(req.body);
  const ins = await db.query<any>(`INSERT INTO nutrient_solutions (organization_id, subject_type, subject_id, name, preset, growth_stage, targets, source_water, options, result, ec_estimate_ms_cm, status, notes, created_by)
                                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    [row.organization_id, req.body.subject_type, row.id, d.name, d.preset || null, d.growth_stage || null, JSON.stringify(c.targets), JSON.stringify(c.water),
      JSON.stringify(c.options), JSON.stringify(c.result), c.result.ec_estimate_ms_cm, d.notes || null, req.user!.id]);
  await audit(req, 'create', 'nutrient_solution', ins.insertId, { after: { subject: `${def.entity} ${row.id}`, name: d.name, targets: c.targets }, orgId: row.organization_id });
  res.status(201).json({ data: { id: ins.insertId, status: 'draft', result: c.result } });
}));

/** draft → approved (archives the previous approved recipe of the system) → archived. Approved recipes are never edited. */
r.put('/:id/status', ah(async (req, res) => {
  const id = idParam(req);
  const sol = await one<any>(db, 'SELECT * FROM nutrient_solutions WHERE id = ?', [id]);
  if (!sol) throw notFound('nutrient solution');
  const d = validate<any>(req.body, { status: { type: 'string', required: true, enum: ['approved', 'archived'] } });
  const { def, row } = await subjectOf(req, sol.subject_type, sol.subject_id, d.status === 'approved' ? 'approve' : 'edit');
  const allowed: Record<string, string[]> = { draft: ['approved', 'archived'], approved: ['archived'], archived: [] };
  if (allowed[sol.status].indexOf(d.status) < 0) throw badRequest(`a ${sol.status} recipe cannot become ${d.status}`);
  await transaction(async (q) => {
    if (d.status === 'approved') {
      await q.query("UPDATE nutrient_solutions SET status = 'archived', updated_at = UTC_TIMESTAMP() WHERE subject_type = ? AND subject_id = ? AND status = 'approved'", [sol.subject_type, sol.subject_id]);
      await q.query("UPDATE nutrient_solutions SET status = 'approved', approved_by = ?, approved_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?", [req.user!.id, id]);
    } else await q.query("UPDATE nutrient_solutions SET status = 'archived', updated_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await audit(req, `status_${d.status}`, 'nutrient_solution', id, { before: { status: sol.status }, after: { status: d.status, subject: `${def.entity} ${row.id}` }, orgId: row.organization_id }, q);
  });
  res.json({ data: { id, status: d.status } });
}));

r.delete('/:id', ah(async (req, res) => {
  const id = idParam(req);
  const sol = await one<any>(db, 'SELECT * FROM nutrient_solutions WHERE id = ?', [id]);
  if (!sol) throw notFound('nutrient solution');
  const { row } = await subjectOf(req, sol.subject_type, sol.subject_id, 'delete');
  if (sol.status !== 'draft') throw badRequest('only draft recipes can be deleted; archive approved ones');
  await db.query('DELETE FROM nutrient_solutions WHERE id = ?', [id]);
  await audit(req, 'delete', 'nutrient_solution', id, { before: { name: sol.name, status: sol.status }, orgId: row.organization_id });
  res.status(204).end();
}));

async function recipeLines(req: Request, solutionId: any, subjectType: string, subjectId: number) {
  if (!solutionId) return undefined;
  const sol = await one<any>(db, 'SELECT result, subject_type, subject_id FROM nutrient_solutions WHERE id = ?', [Number(solutionId)]);
  if (!sol || sol.subject_type !== subjectType || Number(sol.subject_id) !== subjectId) throw badRequest('solution_id does not belong to this system');
  return (JSON.parse(sol.result).lines as any[]).map((l) => ({ name: l.name, g: l.g_per_1000l }));
}

/** FR-016: per-shelf solution demand and delivery for a vertical facility. */
r.get('/distribution/vertical/:id', ah(async (req, res) => {
  const { row } = await subjectOf(req, 'vertical_facility', idParam(req), 'view');
  const q = req.query as any;
  const shelves = await db.query<any[]>(`SELECT s.id, r.rack_code, s.level_no, s.height_from_floor_m, s.growing_area_m2, s.plants_per_m2, c.common_name AS crop
                                           FROM vertical_shelves s JOIN vertical_racks r ON r.id = s.vertical_rack_id LEFT JOIN crops c ON c.id = s.crop_id
                                          WHERE r.vertical_facility_id = ? ORDER BY r.rack_code, s.level_no`, [row.id]);
  if (!shelves.length) throw badRequest('generate the racks and shelves first');
  const num = (v: any, dflt: number) => (v === undefined || v === '' ? dflt : Number(v));
  try {
    const out = distributeSolution(shelves.map((s) => ({ id: s.id, rack: s.rack_code, level: s.level_no, height_m: Number(s.height_from_floor_m || 0),
      area_m2: Number(s.growing_area_m2 || 0), crop: s.crop, plants: s.plants_per_m2 != null ? Math.floor(Number(s.plants_per_m2) * Number(s.growing_area_m2 || 0)) : null })), {
      uptake_l_m2_day: num(q.uptake_l_m2_day, 3), events_per_day: num(q.events_per_day, 6), event_min: num(q.event_min, 10), supply_head_m: num(q.supply_head_m, 10),
      emitter_exponent: num(q.emitter_exponent, 0.5), runoff_pct: num(q.runoff_pct, 20), reservoir_l: q.reservoir_l ? Number(q.reservoir_l) : undefined,
      g_per_1000l: await recipeLines(req, q.solution_id, 'vertical_facility', row.id),
    });
    res.json({ data: { ...out, assumptions: 'Uptake defaults to 3 L/m²/day (leafy crops under LEDs are often 2–4); measure your own and enter it.' } });
  } catch (e: any) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
}));

/** FR-014: reservoir turnover and channel flow for a hydroponic system. */
r.get('/reservoir/hydroponic/:id', ah(async (req, res) => {
  const { row } = await subjectOf(req, 'hydroponic_system', idParam(req), 'view');
  const q = req.query as any;
  const ch = await one<any>(db, 'SELECT COUNT(*) AS channels, COALESCE(SUM(plant_sites), 0) AS sites FROM hydroponic_channels WHERE hydroponic_system_id = ?', [row.id]);
  const perPlant = q.uptake_l_plant_day !== undefined && q.uptake_l_plant_day !== '' ? Number(q.uptake_l_plant_day) : 0.2;
  if (!(perPlant > 0 && perPlant <= 20)) throw badRequest('uptake_l_plant_day must be 0–20');
  const sites = Number(ch.sites), channels = Number(ch.channels), vol = row.reservoir_volume_l != null ? Number(row.reservoir_volume_l) : null;
  const daily = sites * perPlant;
  const lines = await recipeLines(req, q.solution_id, 'hydroponic_system', row.id);
  const warnings: string[] = [];
  const perChannel = channels && row.flow_rate_l_min != null ? Number(row.flow_rate_l_min) / channels : null;
  if (row.system_type === 'nft' && perChannel != null && (perChannel < 1 || perChannel > 2)) warnings.push(`NFT channels get ${perChannel.toFixed(2)} L/min each; 1–2 L/min per channel is the usual range`);
  const days = vol && daily > 0 ? Math.round(((vol * 0.3) / daily) * 10) / 10 : null; // top up when 30 % has been used (EC drift)
  if (days != null && days < 1) warnings.push('more than 30% of the reservoir is used each day: top up continuously or enlarge the reservoir');
  if (!sites) warnings.push('generate the channel layout first to know the plant sites');
  res.json({ data: { plant_sites: sites, channels, reservoir_l: vol, uptake_l_day: Math.round(daily * 10) / 10, flow_per_channel_l_min: perChannel != null ? Math.round(perChannel * 100) / 100 : null,
    top_up_every_days: days, salts_per_day_g: (lines || []).map((l) => ({ name: l.name, g: Math.round((l.g * daily) / 100) / 10 })),
    warnings, method: `Uptake = plant sites × ${perPlant} L/plant/day (assumption; measure and adjust). Top-up interval = 30% of the reservoir ÷ daily uptake, a common point to top up and re-check EC; replace the solution fully every 2–4 weeks in recirculating systems.` } });
}));

export default r;
