/**
 * Climate (FR-019), fertiliser & nutrients (FR-021), operations (FR-022),
 * harvest & yield (FR-023), economics (FR-024), production batches and inventory.
 */
import { Router } from 'express';
import { db, one, transaction } from '../db';
import { ah, badRequest, idParam, validate, queryId } from '../http';
import { deriveObservation, monthlySummary } from '../lib/climate';
import { pumpEnergyCost, seedCost } from '../lib/costs';
import { COST_CATEGORIES, grossMargin, sensitivity } from '../lib/economics';
import { fertilizerQuantities, nutrientBalance, soilAdjustedTarget } from '../lib/nutrients';
import { audit } from '../middleware/audit';
import { orgScope, requirePermission, scopeSql } from '../middleware/auth';
import { childRouter, crudRouter, getScoped } from './crud';

const num = (v: any) => (v == null ? null : Number(v));

// ================================================================== climate
export const climate = Router();

const OBS_SCHEMA = {
  observed_on: { type: 'date', required: true }, tmin_c: { type: 'number' }, tmax_c: { type: 'number' }, tmean_c: { type: 'number' },
  rh_pct: { type: 'number', min: 0, max: 100 }, rain_mm: { type: 'number', min: 0, max: 2000 }, wind_m_s: { type: 'number', min: 0, max: 100 },
  solar_mj_m2: { type: 'number', min: 0, max: 50 }, et0_mm: { type: 'number', min: 0, max: 30 },
} as const;

climate.post('/stations/:id/import', requirePermission('climate.import'), ah(async (req, res) => {
  const st = await getScoped(req, 'climate_stations', idParam(req), 'climate station');
  const rows: any[] = Array.isArray(req.body && req.body.rows) ? req.body.rows : [];
  if (!rows.length || rows.length > 20000) throw badRequest('rows must contain 1-20000 daily observations');
  const prepared: any[] = [];
  const errors: string[] = [];
  rows.forEach((raw, i) => {
    try {
      const v = validate<any>(raw, OBS_SCHEMA as any);
      const d = deriveObservation(v, Number(st.latitude));
      if (d.errors.length) errors.push(`row ${i + 1}: ${d.errors.join(', ')}`); else prepared.push(d.row);
    } catch (e: any) { errors.push(`row ${i + 1}: ${(e.details || [e.message]).join(', ')}`); }
  });
  // FR-033: validated before insertion - all or nothing.
  if (errors.length) throw badRequest(`${errors.length} invalid row(s); nothing imported`, errors.slice(0, 50));
  await transaction(async (q) => {
    for (const o of prepared) {
      await q.query(`INSERT INTO climate_observations (station_id, observed_on, tmin_c, tmax_c, tmean_c, rh_pct, rain_mm, wind_m_s, solar_mj_m2, et0_mm, frost, gdd, created_by)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                     ON DUPLICATE KEY UPDATE tmin_c = VALUES(tmin_c), tmax_c = VALUES(tmax_c), tmean_c = VALUES(tmean_c), rh_pct = VALUES(rh_pct), rain_mm = VALUES(rain_mm),
                       wind_m_s = VALUES(wind_m_s), solar_mj_m2 = VALUES(solar_mj_m2), et0_mm = VALUES(et0_mm), frost = VALUES(frost), gdd = VALUES(gdd), updated_at = UTC_TIMESTAMP()`,
        [st.id, o.observed_on, o.tmin_c, o.tmax_c, o.tmean_c, o.rh_pct, o.rain_mm, o.wind_m_s, o.solar_mj_m2, o.et0_mm, o.frost, o.gdd, req.user!.id]);
    }
    await audit(req, 'import', 'climate_observations', st.id, { after: { rows: prepared.length }, orgId: st.organization_id }, q);
  });
  res.status(201).json({ data: { imported: prepared.length } });
}));

climate.get('/stations/:id/summary', requirePermission('climate.view'), ah(async (req, res) => {
  const st = await getScoped(req, 'climate_stations', idParam(req), 'climate station');
  const from = typeof req.query.from === 'string' ? req.query.from : null;
  const to = typeof req.query.to === 'string' ? req.query.to : null;
  const rows = await db.query<any[]>(`SELECT observed_on, tmin_c, tmax_c, tmean_c, rain_mm, et0_mm FROM climate_observations
                                       WHERE station_id = ? AND (? IS NULL OR observed_on >= ?) AND (? IS NULL OR observed_on <= ?) ORDER BY observed_on`, [st.id, from, from, to, to]);
  const monthly = monthlySummary(rows.map((r) => ({ ...r, tmin_c: num(r.tmin_c), tmax_c: num(r.tmax_c), tmean_c: num(r.tmean_c), rain_mm: num(r.rain_mm), et0_mm: num(r.et0_mm) })));
  res.json({ data: { station: st, days: rows.length, monthly } });
}));

climate.use('/stations', crudRouter({
  table: 'climate_stations', entity: 'climate_station', module: 'climate', filters: ['farm_id'], parents: { farm_id: 'farms' },
  schema: { farm_id: { type: 'integer', min: 1 }, name: { type: 'string', required: true }, latitude: { type: 'number', required: true, min: -90, max: 90 },
    longitude: { type: 'number', required: true, min: -180, max: 180 }, elevation_m: { type: 'number', min: -500, max: 9000 }, source: { type: 'string', maxLength: 64 } },
}));

climate.use('/observations', childRouter({
  table: 'climate_observations', entity: 'climate_observation', module: 'climate', orderBy: 'observed_on DESC',
  parent: { table: 'climate_stations', column: 'station_id', entity: 'climate station' }, schema: OBS_SCHEMA as any,
  derived: ['tmean_c', 'gdd', 'et0_mm', 'frost'],
  duplicate: 'this station already has an observation for that date; edit or delete that one instead',
  prepare: async (data, parent) => {
    const st = await one<any>(db, 'SELECT latitude FROM climate_stations WHERE id = ?', [parent.id]);
    const d = deriveObservation(data, Number(st.latitude));
    if (d.errors.length) throw badRequest('invalid observation', d.errors);
    return d.row;
  },
}));

// ================================================================== nutrients
export const nutrients = Router();

nutrients.get('/products', requirePermission('nutrients.view'), ah(async (req, res) => {
  const org = req.user!.isSuperAdmin ? null : req.user!.organizationId;
  res.json({ data: await db.query('SELECT * FROM fertilizer_products WHERE organization_id IS NULL OR ? IS NULL OR organization_id = ? ORDER BY name', [org, org]) });
}));

nutrients.post('/products', requirePermission('nutrients.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    name: { type: 'string', required: true }, form: { type: 'string', maxLength: 32 },
    n_pct: { type: 'number', required: true, min: 0, max: 100 }, p2o5_pct: { type: 'number', required: true, min: 0, max: 100 }, k2o_pct: { type: 'number', required: true, min: 0, max: 100 },
    s_pct: { type: 'number', min: 0, max: 100 }, ca_pct: { type: 'number', min: 0, max: 100 }, mg_pct: { type: 'number', min: 0, max: 100 }, price_per_kg: { type: 'number', min: 0 },
  });
  if (d.n_pct + d.p2o5_pct + d.k2o_pct > 100) throw badRequest('N + P2O5 + K2O cannot exceed 100%');
  const orgId = orgScope(req, true);
  const r = await db.query<any>(`INSERT INTO fertilizer_products (organization_id, name, form, n_pct, p2o5_pct, k2o_pct, s_pct, ca_pct, mg_pct, price_per_kg, created_by)
                                 VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [orgId, d.name, d.form, d.n_pct, d.p2o5_pct, d.k2o_pct, d.s_pct, d.ca_pct, d.mg_pct, d.price_per_kg, req.user!.id]);
  await audit(req, 'create', 'fertilizer_product', r.insertId, { after: d, orgId });
  res.status(201).json({ data: await one(db, 'SELECT * FROM fertilizer_products WHERE id = ?', [r.insertId]) });
}));

/** Fertiliser quantity calculation from crop requirement + soil test + chosen products. */
nutrients.post('/calculate', requirePermission('nutrients.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    crop_id: { type: 'integer', min: 1 }, field_id: { type: 'integer', min: 1 }, area_ha: { type: 'number', required: true, min: 0.0001 },
    target: { type: 'object' }, product_ids: { type: 'array' }, previous_legume: { type: 'boolean' }, soil: { type: 'object' },
  });
  let base = d.target ? { n: Number(d.target.n || 0), p2o5: Number(d.target.p2o5 || 0), k2o: Number(d.target.k2o || 0) } : null;
  if (!base && d.crop_id) {
    const r = await one<any>(db, 'SELECT n_kg_ha, p2o5_kg_ha, k2o_kg_ha FROM crop_requirements WHERE crop_id = ?', [d.crop_id]);
    if (!r) throw badRequest('crop has no nutrient requirement');
    base = { n: Number(r.n_kg_ha || 0), p2o5: Number(r.p2o5_kg_ha || 0), k2o: Number(r.k2o_kg_ha || 0) };
  }
  if (!base) throw badRequest('give target {n, p2o5, k2o} or crop_id');
  let soil = d.soil || {};
  if (d.field_id) {
    const f = await getScoped(req, 'fields', d.field_id, 'field');
    const s = await one<any>(db, `SELECT r.p_mg_kg, r.k_mg_kg, r.organic_matter_pct FROM soil_samples s JOIN soil_test_results r ON r.soil_sample_id = s.id
                                   WHERE s.field_id = ? ORDER BY s.sampled_on DESC LIMIT 1`, [f.id]);
    if (s) soil = { p_mg_kg: num(s.p_mg_kg), k_mg_kg: num(s.k_mg_kg), organic_matter_pct: num(s.organic_matter_pct), ...soil };
  }
  const adj = soilAdjustedTarget(base, soil, !!d.previous_legume);
  const org = req.user!.isSuperAdmin ? null : req.user!.organizationId;
  const ids: number[] = (d.product_ids || []).map(Number);
  const products = await db.query<any[]>(`SELECT * FROM fertilizer_products WHERE (organization_id IS NULL OR ? IS NULL OR organization_id = ?) AND (? = 0 OR id IN (?))`,
    [org, org, ids.length, ids.length ? ids : [0]]);
  const plan = fertilizerQuantities(adj.target, products.map((p) => ({ id: p.id, name: p.name, n_pct: Number(p.n_pct), p2o5_pct: Number(p.p2o5_pct), k2o_pct: Number(p.k2o_pct), price_per_kg: num(p.price_per_kg) })), d.area_ha);
  res.json({ data: { base_target: base, soil_used: soil, adjusted: adj, plan } });
}));

nutrients.use('/plans', crudRouter({
  table: 'fertilizer_plans', entity: 'fertilizer_plan', module: 'nutrients', filters: ['allocation_id', 'status'], parents: { allocation_id: 'crop_allocations' },
  schema: { allocation_id: { type: 'integer', required: true, min: 1 }, name: { type: 'string', required: true },
    method: { type: 'string', required: true, enum: ['broadcast', 'banded', 'fertigation', 'foliar'] },
    n_target_kg_ha: { type: 'number', min: 0 }, p2o5_target_kg_ha: { type: 'number', min: 0 }, k2o_target_kg_ha: { type: 'number', min: 0 },
    status: { type: 'string', enum: ['draft', 'approved', 'archived'] } },
}));

nutrients.use('/applications', childRouter({
  table: 'nutrient_applications', entity: 'nutrient_application', module: 'nutrients', orderBy: 'COALESCE(applied_date, planned_date)',
  parent: { table: 'fertilizer_plans', column: 'fertilizer_plan_id', entity: 'fertilizer plan' },
  schema: { product_id: { type: 'integer', required: true, min: 1 }, planned_date: { type: 'date' }, applied_date: { type: 'date' },
    quantity_kg: { type: 'number', required: true, min: 0.001 }, growth_stage: { type: 'string', maxLength: 64 } },
  prepare: async (data, parent) => {
    const p = await one(db, 'SELECT id FROM fertilizer_products WHERE id = ? AND (organization_id IS NULL OR organization_id = ?)', [data.product_id, parent.organization_id]);
    if (!p) throw badRequest('unknown fertiliser product');
    return data;
  },
}));

/** Planned vs applied nutrients for a plan, and balance against measured or expected removal. */
nutrients.get('/plans/:id/balance', requirePermission('nutrients.view'), ah(async (req, res) => {
  const plan = await getScoped(req, 'fertilizer_plans', idParam(req), 'fertilizer plan');
  const alloc = await one<any>(db, 'SELECT a.*, c.common_name FROM crop_allocations a JOIN crops c ON c.id = a.crop_id WHERE a.id = ?', [plan.allocation_id]);
  const apps = await db.query<any[]>(`SELECT a.*, p.n_pct, p.p2o5_pct, p.k2o_pct, p.name FROM nutrient_applications a JOIN fertilizer_products p ON p.id = a.product_id
                                       WHERE a.fertilizer_plan_id = ?`, [plan.id]);
  const ha = Number(alloc.allocated_area_m2) / 10000;
  const sum = (applied: boolean) => apps.filter((a) => !applied || a.applied_date).reduce((s, a) => ({
    n: s.n + (Number(a.quantity_kg) * Number(a.n_pct)) / 100 / ha, p2o5: s.p2o5 + (Number(a.quantity_kg) * Number(a.p2o5_pct)) / 100 / ha,
    k2o: s.k2o + (Number(a.quantity_kg) * Number(a.k2o_pct)) / 100 / ha }), { n: 0, p2o5: 0, k2o: 0 });
  const round = (o: any) => ({ n: Math.round(o.n * 10) / 10, p2o5: Math.round(o.p2o5 * 10) / 10, k2o: Math.round(o.k2o * 10) / 10 });
  const y = await one<any>(db, 'SELECT AVG(yield_t_ha) AS t FROM yield_measurements WHERE allocation_id = ?', [alloc.id]);
  const nr = await one<any>(db, 'SELECT * FROM nutrient_requirements WHERE crop_id = ? ORDER BY target_yield_t_ha DESC LIMIT 1', [alloc.crop_id]);
  let balance = null;
  if (y && y.t != null && nr) {
    const per = { n: Number(nr.n_kg_ha) / Number(nr.target_yield_t_ha), p2o5: Number(nr.p2o5_kg_ha) / Number(nr.target_yield_t_ha), k2o: Number(nr.k2o_kg_ha) / Number(nr.target_yield_t_ha) };
    balance = nutrientBalance(round(sum(true)), Number(y.t), per);
  }
  res.json({ data: { plan, crop: alloc.common_name, area_ha: ha, target: { n: num(plan.n_target_kg_ha), p2o5: num(plan.p2o5_target_kg_ha), k2o: num(plan.k2o_target_kg_ha) },
    planned_kg_ha: round(sum(false)), applied_kg_ha: round(sum(true)), applications: apps,
    removal_balance: balance, note: balance ? null : 'Removal balance needs a measured yield and a nutrient_requirements record for the crop.' } });
}));

// ================================================================== operations
export const operations = Router();

operations.use('/tasks', childRouter({
  table: 'operation_tasks', entity: 'operation_task', module: 'operations', orderBy: 'id',
  parent: { table: 'farm_operations', column: 'operation_id', entity: 'operation' },
  schema: { assigned_to: { type: 'integer', min: 1 }, description: { type: 'string', required: true, maxLength: 500 },
    labor_hours: { type: 'number', min: 0 }, machine_hours: { type: 'number', min: 0 }, status: { type: 'string', enum: ['open', 'done', 'cancelled'] } },
  prepare: async (data, parent) => {
    if (data.assigned_to && !(await one(db, 'SELECT id FROM users WHERE id = ? AND organization_id = ?', [data.assigned_to, parent.organization_id]))) throw badRequest('assignee is not in this organisation');
    return data;
  },
}));

operations.use('/', crudRouter({
  table: 'farm_operations', entity: 'farm_operation', module: 'operations', filters: ['farm_id', 'field_id', 'allocation_id', 'status', 'operation_type'],
  orderBy: 'COALESCE(t.completed_date, t.planned_date) DESC', parents: { farm_id: 'farms', field_id: 'fields', allocation_id: 'crop_allocations' },
  schema: {
    farm_id: { type: 'integer', required: true, min: 1 }, field_id: { type: 'integer', min: 1 }, allocation_id: { type: 'integer', min: 1 },
    operation_type: { type: 'string', required: true, enum: ['land_preparation', 'seed_preparation', 'planting', 'irrigation', 'fertilization', 'cultivation', 'pest_management', 'disease_management', 'pruning', 'harvesting', 'post_harvest'] },
    planned_date: { type: 'date' }, completed_date: { type: 'date' }, status: { type: 'string', enum: ['planned', 'in_progress', 'done', 'cancelled'] }, notes: { type: 'string', maxLength: 5000 },
  },
  prepare: (d) => {
    if (d.status === 'done' && d.completed_date === undefined) d.completed_date = new Date().toISOString().slice(0, 10);
    return d;
  },
}));

// ================================================================== harvest & yield
export const harvest = Router();

const allocParent = { table: 'crop_allocations', column: 'allocation_id', entity: 'allocation' };

harvest.use('/planting-records', childRouter({
  table: 'planting_records', entity: 'planting_record', module: 'operations', parent: allocParent, orderBy: 'planted_on DESC',
  schema: { planted_on: { type: 'date', required: true }, seed_lot: { type: 'string', maxLength: 64 }, seed_quantity_kg: { type: 'number', min: 0 }, plants_established: { type: 'integer', min: 0 } },
}));
harvest.use('/growth-observations', childRouter({
  table: 'growth_observations', entity: 'growth_observation', module: 'operations', parent: allocParent, orderBy: 'observed_on DESC',
  schema: { observed_on: { type: 'date', required: true }, growth_stage: { type: 'string', maxLength: 64 }, plant_height_cm: { type: 'number', min: 0, max: 5000 },
    canopy_cover_pct: { type: 'number', min: 0, max: 100 }, pest_pressure: { type: 'string', enum: ['none', 'low', 'medium', 'high'] },
    disease_pressure: { type: 'string', enum: ['none', 'low', 'medium', 'high'] }, notes: { type: 'string', maxLength: 5000 } },
}));
harvest.use('/records', childRouter({
  table: 'harvest_records', entity: 'harvest_record', module: 'harvest', parent: allocParent, orderBy: 'harvested_on DESC',
  schema: { harvested_on: { type: 'date', required: true }, quantity_kg: { type: 'number', required: true, min: 0 }, grade: { type: 'string', maxLength: 32 }, moisture_pct: { type: 'number', min: 0, max: 100 } },
}));
/** Measured yield (kept separate from AI predictions). yield_t_ha = kg / m² x 10. */
harvest.use('/yields', childRouter({
  table: 'yield_measurements', entity: 'yield_measurement', module: 'harvest', parent: allocParent, orderBy: 'measured_on DESC', derived: ['yield_t_ha'],
  schema: { measured_on: { type: 'date', required: true }, area_m2: { type: 'number', required: true, min: 0.01 }, yield_kg: { type: 'number', required: true, min: 0 },
    method: { type: 'string', required: true, enum: ['full_harvest', 'sample_cut', 'estimate'] } },
  prepare: async (d, parent) => {
    const a = await one<any>(db, 'SELECT allocated_area_m2 FROM crop_allocations WHERE id = ?', [parent.id]);
    if (a && d.area_m2 > Number(a.allocated_area_m2) * 1.0001) throw badRequest('measured area exceeds the allocated area');
    return { ...d, yield_t_ha: Math.round((d.yield_kg / d.area_m2) * 10 * 10000) / 10000 };
  },
}));

/** FR-023 yield analysis: per crop, variety and field; t/ha and t/acre; actual vs predicted. */
harvest.get('/summary', requirePermission('harvest.view'), ah(async (req, res) => {
  const s = scopeSql(req, 'a');
  const farm = queryId(req, 'farm_id');
  const year = queryId(req, 'year');
  const rows = await db.query<any[]>(
    `SELECT a.id AS allocation_id, c.common_name AS crop, v.name AS variety, f.name AS field, a.allocated_area_m2, a.planting_date,
            SUM(y.yield_kg) AS yield_kg, SUM(y.area_m2) AS measured_area_m2,
            (SELECT SUM(h.quantity_kg) FROM harvest_records h WHERE h.allocation_id = a.id) AS harvested_kg
       FROM crop_allocations a JOIN crops c ON c.id = a.crop_id LEFT JOIN crop_varieties v ON v.id = a.variety_id LEFT JOIN fields f ON f.id = a.field_id
       JOIN yield_measurements y ON y.allocation_id = a.id
      WHERE ${s.sql} AND (? IS NULL OR a.farm_id = ?) AND (? IS NULL OR YEAR(y.measured_on) = ?)
      GROUP BY a.id ORDER BY a.planting_date DESC`, [...s.params, farm, farm, year, year]);
  const preds = rows.length ? await db.query<any[]>(
    `SELECT input_refs, output_data FROM ai_predictions WHERE task = 'yield_prediction' AND input_refs REGEXP ?`,
    [`"allocation_id":(${rows.map((r) => r.allocation_id).join('|')})[,}]`]) : [];
  const predicted: Record<number, number> = {};
  for (const p of preds) {
    try { const ref = JSON.parse(p.input_refs); const out = JSON.parse(p.output_data); predicted[ref.allocation_id] = out.result.yield_t_ha; } catch { /* skip malformed */ }
  }
  const per = rows.map((r) => {
    const tha = Number(r.yield_kg) / Number(r.measured_area_m2) * 10;
    return { ...r, yield_t_ha: Math.round(tha * 100) / 100, yield_t_acre: Math.round(tha * 0.40468564224 * 100) / 100,
      predicted_t_ha: predicted[r.allocation_id] != null ? predicted[r.allocation_id] : null,
      prediction_error_pct: predicted[r.allocation_id] ? Math.round(((predicted[r.allocation_id] - tha) / tha) * 1000) / 10 : null };
  });
  const group = (key: string) => {
    const g: Record<string, { kg: number; m2: number; n: number }> = {};
    for (const r of rows) { const k = r[key] || '(none)'; g[k] = g[k] || { kg: 0, m2: 0, n: 0 }; g[k].kg += Number(r.yield_kg); g[k].m2 += Number(r.measured_area_m2); g[k].n++; }
    return Object.entries(g).map(([k, v]) => ({ [key]: k, allocations: v.n, total_t: Math.round(v.kg / 10) / 100, yield_t_ha: Math.round((v.kg / v.m2) * 10 * 100) / 100 }));
  };
  res.json({ data: { allocations: per, by_crop: group('crop'), by_variety: group('variety'), by_field: group('field') } });
}));

/** Year-over-year production (FR-023 historical analysis): measured yield per year and crop, with change vs the previous year. */
harvest.get('/history', requirePermission('harvest.view'), ah(async (req, res) => {
  const s = scopeSql(req, 'a');
  const farm = queryId(req, 'farm_id');
  const rows = await db.query<any[]>(
    `SELECT YEAR(y.measured_on) AS year, c.common_name AS crop, COUNT(DISTINCT a.id) AS allocations, SUM(y.yield_kg) AS yield_kg, SUM(y.area_m2) AS area_m2
       FROM yield_measurements y JOIN crop_allocations a ON a.id = y.allocation_id JOIN crops c ON c.id = a.crop_id
      WHERE ${s.sql} AND (? IS NULL OR a.farm_id = ?)
      GROUP BY YEAR(y.measured_on), c.common_name ORDER BY crop, year`, [...s.params, farm, farm]);
  const harvested = await db.query<any[]>(
    `SELECT YEAR(h.harvested_on) AS year, c.common_name AS crop, SUM(h.quantity_kg) AS kg
       FROM harvest_records h JOIN crop_allocations a ON a.id = h.allocation_id JOIN crops c ON c.id = a.crop_id
      WHERE ${s.sql} AND (? IS NULL OR a.farm_id = ?) GROUP BY YEAR(h.harvested_on), c.common_name`, [...s.params, farm, farm]);
  const out = rows.map((r) => {
    const tha = Number(r.area_m2) > 0 ? (Number(r.yield_kg) / Number(r.area_m2)) * 10 : null;
    const h = harvested.find((x) => x.year === r.year && x.crop === r.crop);
    return { year: Number(r.year), crop: r.crop, allocations: Number(r.allocations), measured_area_ha: Math.round(Number(r.area_m2) / 100) / 100,
      yield_t_ha: tha != null ? Math.round(tha * 100) / 100 : null, harvested_t: h ? Math.round(Number(h.kg) / 10) / 100 : null };
  });
  for (const r of out) {
    const prev = out.find((x) => x.crop === r.crop && x.year === r.year - 1);
    (r as any).change_vs_previous_pct = prev && prev.yield_t_ha && r.yield_t_ha != null ? Math.round(((r.yield_t_ha - prev.yield_t_ha) / prev.yield_t_ha) * 1000) / 10 : null;
  }
  const years = Array.from(new Set(out.map((r) => r.year))).sort();
  const totals = years.map((y) => {
    const h = harvested.filter((x) => Number(x.year) === y).reduce((t, x) => t + Number(x.kg), 0);
    return { year: y, crops: out.filter((r) => r.year === y).length, harvested_t: Math.round(h / 10) / 100 };
  });
  res.json({ data: { rows: out, years, totals, note: 'Measured yield only (yield measurements and harvest records); AI predictions are not included.' } });
}));

const FACILITY_TABLES: Record<string, string> = { greenhouse: 'greenhouses', hydroponic_system: 'hydroponic_systems', aquaponic_system: 'aquaponic_systems', vertical_facility: 'vertical_facilities' };

/**
 * Production batches / cycles. A batch belongs to a field allocation, or to a CEA facility
 * (greenhouse, hydroponic, aquaponic or vertical) for FR-013/016 production schedules.
 */
export const batches = Router();
batches.get('/', requirePermission('harvest.view'), ah(async (req, res) => {
  const s = scopeSql(req, 'b');
  const q = req.query;
  res.json({ data: await db.query(
    `SELECT b.*, c.common_name AS crop_name FROM production_batches b LEFT JOIN crops c ON c.id = b.crop_id
      WHERE ${s.sql} AND (? IS NULL OR b.allocation_id = ?) AND (? IS NULL OR b.facility_type = ?) AND (? IS NULL OR b.facility_id = ?) AND (? IS NULL OR b.status = ?)
      ORDER BY b.start_date DESC LIMIT 1000`,
    [...s.params, q.allocation_id || null, q.allocation_id || null, q.facility_type || null, q.facility_type || null, q.facility_id || null, q.facility_id || null, q.status || null, q.status || null]) });
}));
batches.use('/', crudRouter({
  table: 'production_batches', entity: 'production_batch', module: 'harvest', filters: ['allocation_id', 'facility_type', 'facility_id', 'status'], parents: { allocation_id: 'crop_allocations' },
  schema: { allocation_id: { type: 'integer', min: 1 }, batch_code: { type: 'string', required: true, maxLength: 64 }, start_date: { type: 'date', required: true },
    end_date: { type: 'date' }, units_produced: { type: 'number', min: 0 }, unit: { type: 'string', maxLength: 16 },
    facility_type: { type: 'string', enum: Object.keys(FACILITY_TABLES) }, facility_id: { type: 'integer', min: 1 }, crop_id: { type: 'integer', min: 1 },
    status: { type: 'string', enum: ['planned', 'growing', 'harvested', 'cancelled'] }, notes: { type: 'string', maxLength: 2000 } },
  prepare: async (d, req, before) => {
    const m = { ...(before || {}), ...d };
    if ((m.facility_type == null) !== (m.facility_id == null)) throw badRequest('facility_type and facility_id go together');
    if (m.facility_type) await getScoped(req, FACILITY_TABLES[m.facility_type], Number(m.facility_id), m.facility_type.replace('_', ' '));
    if (!before && !m.allocation_id && !m.facility_type) throw badRequest('a batch needs an allocation or a facility');
    if (m.end_date && m.start_date && String(m.end_date).slice(0, 10) < String(m.start_date).slice(0, 10)) throw badRequest('end_date is before start_date');
    if (d.crop_id && !(await one(db, 'SELECT id FROM crops WHERE id = ? AND (organization_id IS NULL OR organization_id = ?)', [d.crop_id, req.user!.organizationId]))
      && !req.user!.isSuperAdmin) throw badRequest('crop not found');
    if (!before && d.status === undefined) d.status = 'planned';
    return d;
  },
}));

export const inventory = crudRouter({
  table: 'inventory_items', entity: 'inventory_item', module: 'operations', filters: ['farm_id', 'category'], searchColumn: 'name', orderBy: 't.category, t.name',
  parents: { farm_id: 'farms' },
  schema: { farm_id: { type: 'integer', min: 1 }, name: { type: 'string', required: true },
    category: { type: 'string', required: true, enum: ['seed', 'fertilizer', 'chemical', 'fuel', 'material', 'produce', 'other'] },
    quantity: { type: 'number', required: true, min: 0 }, unit: { type: 'string', required: true, maxLength: 16 }, unit_cost: { type: 'number', min: 0 } },
});

// ================================================================== economics
export const economics = Router();

economics.use('/expenses', crudRouter({
  table: 'farm_expenses', entity: 'farm_expense', module: 'economics', filters: ['farm_id', 'allocation_id', 'category'], orderBy: 't.incurred_on DESC',
  parents: { farm_id: 'farms', allocation_id: 'crop_allocations' },
  schema: { farm_id: { type: 'integer', required: true, min: 1 }, allocation_id: { type: 'integer', min: 1 }, category: { type: 'string', required: true, enum: COST_CATEGORIES },
    incurred_on: { type: 'date', required: true }, amount: { type: 'number', required: true, min: 0 }, currency: { type: 'string', required: true, maxLength: 3, pattern: /^[A-Z]{3}$/ },
    notes: { type: 'string', maxLength: 500 } },
}));

economics.use('/revenues', crudRouter({
  table: 'farm_revenues', entity: 'farm_revenue', module: 'economics', filters: ['farm_id', 'allocation_id'], orderBy: 't.received_on DESC',
  parents: { farm_id: 'farms', allocation_id: 'crop_allocations' },
  schema: { farm_id: { type: 'integer', required: true, min: 1 }, allocation_id: { type: 'integer', min: 1 }, received_on: { type: 'date', required: true },
    quantity_kg: { type: 'number', min: 0 }, amount: { type: 'number', required: true, min: 0 }, currency: { type: 'string', required: true, maxLength: 3, pattern: /^[A-Z]{3}$/ },
    buyer: { type: 'string' } },
}));

economics.post('/scenario', requirePermission('economics.view'), ah(async (req, res) => {
  const scenarios: any[] = Array.isArray(req.body && req.body.scenarios) ? req.body.scenarios : [req.body];
  if (!scenarios.length || scenarios.length > 10) throw badRequest('give 1-10 scenarios');
  try {
    res.json({ data: scenarios.map((s) => ({ ...grossMargin(s), sensitivity: sensitivity(s) })) });
  } catch (e) {
    if (e instanceof RangeError) throw badRequest(e.message);
    throw e;
  }
}));

/** FR-024 calculated costs: seed (from population or seed rate) and pump energy. The result can be saved as an expense. */
economics.post('/calc/seed-cost', requirePermission('economics.view'), (req, res) => {
  try { res.json({ data: seedCost(validate<any>(req.body, { area_ha: { type: 'number', required: true }, price_per_kg: { type: 'number', required: true },
    seed_rate_kg_ha: { type: 'number' }, plants_per_ha: { type: 'number' }, seeds_per_hill: { type: 'number', min: 1, max: 20 }, germination_pct: { type: 'number' },
    emergence_pct: { type: 'number' }, thousand_seed_weight_g: { type: 'number' }, waste_pct: { type: 'number', min: 0, max: 100 } })) }); }
  catch (e) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
});
economics.post('/calc/energy-cost', requirePermission('economics.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, { pump_id: { type: 'integer', min: 1 }, power_kw: { type: 'number' }, flow_m3_h: { type: 'number' }, head_m: { type: 'number' },
    efficiency_pct: { type: 'number' }, hours_per_irrigation: { type: 'number', required: true }, irrigations: { type: 'number', required: true },
    tariff_per_kwh: { type: 'number', required: true } });
  if (d.pump_id) {
    const p = await getScoped(req, 'pumps', d.pump_id, 'pump');
    if (d.power_kw == null && p.power_kw != null) d.power_kw = Number(p.power_kw);
    if (d.flow_m3_h == null && p.rated_flow_m3_h != null) d.flow_m3_h = Number(p.rated_flow_m3_h);
    if (d.head_m == null && p.rated_head_m != null) d.head_m = Number(p.rated_head_m);
    if (d.efficiency_pct == null && p.efficiency_pct != null) d.efficiency_pct = Number(p.efficiency_pct);
  }
  try { res.json({ data: pumpEnergyCost(d) }); } catch (e) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
}));

/** Actual costs, revenue and gross margin per allocation (FR-024 production costs). */
economics.get('/summary', requirePermission('economics.view'), ah(async (req, res) => {
  const org = orgScope(req);
  const farm = queryId(req, 'farm_id');
  const year = queryId(req, 'year');
  const costs = await db.query<any[]>(`SELECT allocation_id, category, currency, SUM(amount) AS amount FROM farm_expenses
                                        WHERE (? IS NULL OR organization_id = ?) AND (? IS NULL OR farm_id = ?) AND (? IS NULL OR YEAR(incurred_on) = ?)
                                        GROUP BY allocation_id, category, currency`, [org, org, farm, farm, year, year]);
  const revs = await db.query<any[]>(`SELECT allocation_id, currency, SUM(amount) AS amount, SUM(quantity_kg) AS kg FROM farm_revenues
                                       WHERE (? IS NULL OR organization_id = ?) AND (? IS NULL OR farm_id = ?) AND (? IS NULL OR YEAR(received_on) = ?)
                                       GROUP BY allocation_id, currency`, [org, org, farm, farm, year, year]);
  const currencies = Array.from(new Set([...costs, ...revs].map((r) => r.currency)));
  const allocIds = Array.from(new Set([...costs, ...revs].map((r) => r.allocation_id).filter((x) => x != null)));
  const allocs = allocIds.length ? await db.query<any[]>(`SELECT a.id, c.common_name AS crop, f.name AS field, a.allocated_area_m2 FROM crop_allocations a
                                                          JOIN crops c ON c.id = a.crop_id LEFT JOIN fields f ON f.id = a.field_id WHERE a.id IN (?)`, [allocIds]) : [];
  const line = (id: number | null, cur: string) => {
    const cs = costs.filter((c) => c.allocation_id === id && c.currency === cur);
    const cost = cs.reduce((s, c) => s + Number(c.amount), 0);
    const rev = revs.filter((r) => r.allocation_id === id && r.currency === cur).reduce((s, r) => s + Number(r.amount), 0);
    const a = allocs.find((x) => x.id === id);
    const ha = a ? Number(a.allocated_area_m2) / 10000 : null;
    return { allocation_id: id, crop: a ? a.crop : '(farm overhead)', field: a ? a.field : null, currency: cur,
      costs_by_category: Object.fromEntries(cs.map((c) => [c.category, Number(c.amount)])), cost_total: cost, revenue_total: rev, gross_margin: rev - cost,
      gross_margin_per_ha: ha ? Math.round(((rev - cost) / ha) * 100) / 100 : null };
  };
  const lines: any[] = [];
  for (const cur of currencies) for (const id of [...allocIds, null]) {
    const l = line(id as any, cur);
    if (l.cost_total || l.revenue_total) lines.push(l);
  }
  const totals = currencies.map((cur) => {
    const ls = lines.filter((l) => l.currency === cur);
    return { currency: cur, cost: ls.reduce((s, l) => s + l.cost_total, 0), revenue: ls.reduce((s, l) => s + l.revenue_total, 0),
      gross_margin: ls.reduce((s, l) => s + l.gross_margin, 0) };
  });
  res.json({ data: { lines, totals, note: currencies.length > 1 ? 'Several currencies: totals are kept per currency (no conversion).' : null } });
}));
