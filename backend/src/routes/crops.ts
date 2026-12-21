import { Request, Router } from 'express';
import { db, one, transaction } from '../db';
import { ah, badRequest, forbidden, idParam, notFound, pagination, validate, queryId } from '../http';
import { calculateSpacing } from '../lib/spacing';
import { audit } from '../middleware/audit';
import { orgScope, requirePermission } from '../middleware/auth';
import { getScoped } from './crud';

export const crops = Router();

/** Crops visible to a user: global reference crops (organization_id NULL) plus their organisation's own. */
function cropVisibility(req: Request, alias = 'c') {
  const org = req.user!.isSuperAdmin ? null : req.user!.organizationId;
  return { sql: `(${alias}.organization_id IS NULL OR ? IS NULL OR ${alias}.organization_id = ?)`, params: [org, org] };
}

export async function getCrop(req: Request, id: number) {
  const v = cropVisibility(req);
  const c = await one<any>(db, `SELECT c.*, f.scientific_name AS family, f.min_rotation_gap_seasons AS family_gap_seasons
                                  FROM crops c JOIN crop_families f ON f.id = c.family_id WHERE c.id = ? AND ${v.sql}`, [id, ...v.params]);
  if (!c) throw notFound('crop');
  return c;
}

crops.get('/', requirePermission('crops.view'), ah(async (req, res) => {
  const { limit, offset, page } = pagination(req);
  const v = cropVisibility(req);
  const q = req.query.q ? `%${String(req.query.q)}%` : null;
  const cat = req.query.category ? String(req.query.category) : null;
  const rows = await db.query(
    `SELECT c.id, c.code, c.common_name, c.scientific_name, c.category, c.growth_duration_days, c.is_perennial, c.is_nitrogen_fixer,
            c.color_hex, c.organization_id, f.scientific_name AS family, s.row_spacing_m, s.plant_spacing_m, s.arrangement
       FROM crops c JOIN crop_families f ON f.id = c.family_id
       LEFT JOIN crop_spacing_rules s ON s.crop_id = c.id AND s.system = 'open_field'
      WHERE ${v.sql} AND (? IS NULL OR c.common_name LIKE ? OR c.scientific_name LIKE ?) AND (? IS NULL OR c.category = ?)
      ORDER BY c.common_name LIMIT ? OFFSET ?`, [...v.params, q, q, q, cat, cat, limit, offset]);
  res.json({ data: rows, page, limit });
}));

crops.get('/families', requirePermission('crops.view'), ah(async (_req, res) => {
  res.json({ data: await db.query('SELECT * FROM crop_families ORDER BY scientific_name') });
}));

/** Rotation restriction per crop family (FR-008/FR-011). Families are shared reference data: super administrator only. */
crops.put('/families/:id', requirePermission('crops.edit'), ah(async (req, res) => {
  if (!req.user!.isSuperAdmin) throw forbidden('crop families are shared reference data and can only be edited by a super administrator');
  const id = idParam(req);
  const before = await one<any>(db, 'SELECT * FROM crop_families WHERE id = ?', [id]);
  if (!before) throw notFound('crop family');
  const d = validate<any>(req.body, { min_rotation_gap_seasons: { type: 'integer', min: 0, max: 20 }, common_name: { type: 'string' }, notes: { type: 'string', maxLength: 5000 } }, true);
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields to update');
  if ('min_rotation_gap_seasons' in d && d.min_rotation_gap_seasons == null) throw badRequest('min_rotation_gap_seasons cannot be cleared');
  await db.query(`UPDATE crop_families SET ${cols.map((k) => '`' + k + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((k) => d[k]), id]);
  await audit(req, 'update', 'crop_family', id, { before, after: d });
  res.json({ data: await one(db, 'SELECT * FROM crop_families WHERE id = ?', [id]) });
}));

crops.get('/:id', requirePermission('crops.view'), ah(async (req, res) => {
  const c = await getCrop(req, idParam(req));
  const [characteristics, stages, spacing, seasons, diseases, pests, compat, varieties, family] = await Promise.all([
    one(db, 'SELECT * FROM crop_characteristics WHERE crop_id = ?', [c.id]),
    db.query('SELECT * FROM crop_growth_stages WHERE crop_id = ? ORDER BY stage_order', [c.id]),
    db.query('SELECT * FROM crop_spacing_rules WHERE crop_id = ?', [c.id]),
    db.query('SELECT * FROM crop_seasons WHERE crop_id = ?', [c.id]),
    db.query('SELECT * FROM crop_diseases WHERE crop_id = ?', [c.id]),
    db.query('SELECT * FROM crop_pests WHERE crop_id = ?', [c.id]),
    db.query(`SELECT cc.score, cc.relationship, cc.reason, o.id AS other_id, o.common_name AS other_name
                FROM crop_compatibility cc JOIN crops o ON o.id = IF(cc.crop_a_id = ?, cc.crop_b_id, cc.crop_a_id)
               WHERE (cc.crop_a_id = ? OR cc.crop_b_id = ?) AND (o.organization_id IS NULL OR ? IS NULL OR o.organization_id = ?)`,
      [c.id, c.id, c.id, ...cropVisibility(req).params]),
    db.query('SELECT * FROM crop_varieties WHERE crop_id = ? ORDER BY name', [c.id]),
    one(db, 'SELECT id, scientific_name, common_name, min_rotation_gap_seasons, notes FROM crop_families WHERE id = ?', [c.family_id]),
  ]);
  res.json({ data: { ...c, characteristics, growth_stages: stages, spacing_rules: spacing, seasons, diseases, pests, compatibility: compat, varieties,
    family_detail: family, rotation_restriction: family ? `Do not grow ${family.common_name || family.scientific_name} crops on the same land again within ${family.min_rotation_gap_seasons} season(s).` : null } });
}));

const CROP_SCHEMA = {
  family_id: { type: 'integer', required: true, min: 1 },
  code: { type: 'string', required: true, maxLength: 64, pattern: /^[A-Z0-9_]+$/ },
  common_name: { type: 'string', required: true },
  scientific_name: { type: 'string', required: true },
  species: { type: 'string' },
  category: { type: 'string', required: true, enum: ['cereal', 'legume', 'vegetable', 'fruit', 'tree', 'root_tuber', 'oilseed', 'fibre', 'forage', 'herb', 'flower', 'other'] },
  growth_duration_days: { type: 'integer', min: 1, max: 20000 },
  is_perennial: { type: 'boolean' },
  is_nitrogen_fixer: { type: 'boolean' },
  color_hex: { type: 'string', maxLength: 7, pattern: /^#[0-9A-Fa-f]{6}$/ },
  description: { type: 'string', maxLength: 5000 },
} as const;

/** Administrators add crops for their organisation; super admins may add global reference crops. */
crops.post('/', requirePermission('crops.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, CROP_SCHEMA as any);
  const orgId = req.user!.isSuperAdmin && req.body.global === true ? null : orgScope(req, true);
  const r = await db.query<any>(
    `INSERT INTO crops (organization_id, family_id, code, common_name, scientific_name, species, category, growth_duration_days,
                        is_perennial, is_nitrogen_fixer, color_hex, description, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [orgId, d.family_id, d.code, d.common_name, d.scientific_name, d.species, d.category, d.growth_duration_days,
      d.is_perennial ? 1 : 0, d.is_nitrogen_fixer ? 1 : 0, d.color_hex, d.description, req.user!.id])
    .catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest('crop code already exists'); if (e.code === 'ER_NO_REFERENCED_ROW_2') throw badRequest('unknown family_id'); throw e; });
  await audit(req, 'create', 'crop', r.insertId, { after: d, orgId });
  res.status(201).json({ data: await getCrop(req, r.insertId) });
}));

crops.put('/:id', requirePermission('crops.edit'), ah(async (req, res) => {
  const c = await getCrop(req, idParam(req));
  if (c.organization_id == null && !req.user!.isSuperAdmin) throw forbidden('global reference crops can only be edited by a super administrator');
  const d = validate<any>(req.body, CROP_SCHEMA as any, true);
  for (const b of ['is_perennial', 'is_nitrogen_fixer']) if (b in d) d[b] = d[b] ? 1 : 0;
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields to update');
  await db.query(`UPDATE crops SET ${cols.map((k) => '`' + k + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((k) => d[k]), c.id]);
  await audit(req, 'update', 'crop', c.id, { before: c, after: d });
  res.json({ data: await getCrop(req, c.id) });
}));

crops.get('/:id/varieties', requirePermission('crops.view'), ah(async (req, res) => {
  const c = await getCrop(req, idParam(req));
  res.json({ data: await db.query('SELECT * FROM crop_varieties WHERE crop_id = ? ORDER BY name', [c.id]) });
}));

const VARIETY_SCHEMA: any = {
  name: { type: 'string', required: true }, maturity_days: { type: 'integer', min: 1, max: 20000 },
  potential_yield_t_ha: { type: 'number', min: 0, max: 500 }, rootstock: { type: 'string' },
  pollination_group: { type: 'string', maxLength: 64 }, notes: { type: 'string', maxLength: 5000 },
};

/**
 * Varieties have no organisation column, so varieties of a global reference crop are visible to every
 * organisation: only a super administrator may change them. Organisation crops are edited by their owners.
 */
crops.post('/:id/varieties', requirePermission('crops.create'), ah(async (req, res) => {
  const c = await editableCrop(req, idParam(req));
  const d = validate<any>(req.body, VARIETY_SCHEMA);
  const r = await db.query<any>(
    `INSERT INTO crop_varieties (crop_id, name, maturity_days, potential_yield_t_ha, rootstock, pollination_group, notes, created_by) VALUES (?,?,?,?,?,?,?,?)`,
    [c.id, d.name, d.maturity_days, d.potential_yield_t_ha, d.rootstock, d.pollination_group, d.notes, req.user!.id])
    .catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest('variety already exists'); throw e; });
  await audit(req, 'create', 'crop_variety', r.insertId, { after: d });
  res.status(201).json({ data: await one(db, 'SELECT * FROM crop_varieties WHERE id = ?', [r.insertId]) });
}));

async function cropChild(req: Request, table: string, entity: string) {
  const c = await editableCrop(req, idParam(req));
  const childId = Number(req.params.childId);
  if (!Number.isInteger(childId) || childId < 1) throw badRequest('invalid id');
  const row = await one<any>(db, `SELECT * FROM ${table} WHERE id = ? AND crop_id = ?`, [childId, c.id]);
  if (!row) throw notFound(entity);
  return { c, row };
}

crops.put('/:id/varieties/:childId', requirePermission('crops.edit'), ah(async (req, res) => {
  const { row } = await cropChild(req, 'crop_varieties', 'variety');
  const d = validate<any>(req.body, VARIETY_SCHEMA, true);
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields to update');
  await db.query(`UPDATE crop_varieties SET ${cols.map((k) => '`' + k + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((k) => d[k]), row.id])
    .catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest('variety already exists'); throw e; });
  await audit(req, 'update', 'crop_variety', row.id, { before: row, after: d });
  res.json({ data: await one(db, 'SELECT * FROM crop_varieties WHERE id = ?', [row.id]) });
}));

crops.delete('/:id/varieties/:childId', requirePermission('crops.delete'), ah(async (req, res) => {
  const { row } = await cropChild(req, 'crop_varieties', 'variety');
  const used = await one<any>(db, 'SELECT COUNT(*) AS n FROM crop_allocations WHERE variety_id = ?', [row.id]);
  if (Number(used.n)) throw badRequest(`variety is used by ${used.n} allocation(s); it cannot be deleted`);
  await db.query('DELETE FROM crop_varieties WHERE id = ?', [row.id]);
  await audit(req, 'delete', 'crop_variety', row.id, { before: row });
  res.status(204).end();
}));

// planting / harvest seasons (FR-008)
const SEASON_SCHEMA: any = {
  region: { type: 'string', required: true, maxLength: 64 }, season_name: { type: 'string', required: true, maxLength: 64 },
  plant_start_month: { type: 'integer', required: true, min: 1, max: 12 }, plant_end_month: { type: 'integer', required: true, min: 1, max: 12 },
  harvest_start_month: { type: 'integer', min: 1, max: 12 }, harvest_end_month: { type: 'integer', min: 1, max: 12 },
};
crops.post('/:id/seasons', requirePermission('crops.edit'), ah(async (req, res) => {
  const c = await editableCrop(req, idParam(req));
  const d = validate<any>(req.body, SEASON_SCHEMA);
  if ((d.harvest_start_month == null) !== (d.harvest_end_month == null)) throw badRequest('give both harvest months or neither');
  const r = await db.query<any>(`INSERT INTO crop_seasons (crop_id, region, season_name, plant_start_month, plant_end_month, harvest_start_month, harvest_end_month, created_by)
                                 VALUES (?,?,?,?,?,?,?,?)`, [c.id, d.region, d.season_name, d.plant_start_month, d.plant_end_month, d.harvest_start_month, d.harvest_end_month, req.user!.id]);
  await audit(req, 'add_season', 'crop', c.id, { after: d });
  res.status(201).json({ data: await one(db, 'SELECT * FROM crop_seasons WHERE id = ?', [r.insertId]) });
}));
crops.put('/:id/seasons/:childId', requirePermission('crops.edit'), ah(async (req, res) => {
  const { c, row } = await cropChild(req, 'crop_seasons', 'season');
  const d = validate<any>(req.body, SEASON_SCHEMA, true);
  const merged = { ...row, ...d };
  if ((merged.harvest_start_month == null) !== (merged.harvest_end_month == null)) throw badRequest('give both harvest months or neither');
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields to update');
  await db.query(`UPDATE crop_seasons SET ${cols.map((k) => '`' + k + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((k) => d[k]), row.id]);
  await audit(req, 'update_season', 'crop', c.id, { before: row, after: d });
  res.json({ data: await one(db, 'SELECT * FROM crop_seasons WHERE id = ?', [row.id]) });
}));
crops.delete('/:id/seasons/:childId', requirePermission('crops.edit'), ah(async (req, res) => {
  const { c, row } = await cropChild(req, 'crop_seasons', 'season');
  await db.query('DELETE FROM crop_seasons WHERE id = ?', [row.id]);
  await audit(req, 'delete_season', 'crop', c.id, { before: row });
  res.status(204).end();
}));
crops.delete('/:id/diseases/:childId', requirePermission('crops.edit'), ah(async (req, res) => {
  const { c, row } = await cropChild(req, 'crop_diseases', 'disease');
  await db.query('DELETE FROM crop_diseases WHERE id = ?', [row.id]);
  await audit(req, 'delete_disease', 'crop', c.id, { before: row });
  res.status(204).end();
}));
crops.delete('/:id/pests/:childId', requirePermission('crops.edit'), ah(async (req, res) => {
  const { c, row } = await cropChild(req, 'crop_pests', 'pest');
  await db.query('DELETE FROM crop_pests WHERE id = ?', [row.id]);
  await audit(req, 'delete_pest', 'crop', c.id, { before: row });
  res.status(204).end();
}));

/** Root and canopy characteristics (one row per crop). */
crops.put('/:id/characteristics', requirePermission('crops.edit'), ah(async (req, res) => {
  const c = await editableCrop(req, idParam(req));
  const d = validate<any>(req.body, {
    root_depth_m: { type: 'number', min: 0, max: 30 }, root_type: { type: 'string', enum: ['shallow', 'medium', 'deep', 'tap', 'fibrous'] },
    mature_height_m: { type: 'number', min: 0, max: 150 }, canopy_width_m: { type: 'number', min: 0, max: 100 },
    canopy_type: { type: 'string', enum: ['low', 'medium', 'tall', 'climbing', 'tree'] }, shade_tolerance: { type: 'string', enum: ['low', 'medium', 'high'] },
    growth_habit: { type: 'string', maxLength: 64 },
  }, true);
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields given');
  const before = await one<any>(db, 'SELECT * FROM crop_characteristics WHERE crop_id = ?', [c.id]);
  if (before) await db.query(`UPDATE crop_characteristics SET ${cols.map((k) => '`' + k + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE crop_id = ?`, [...cols.map((k) => d[k]), c.id]);
  else await db.query(`INSERT INTO crop_characteristics (crop_id, ${cols.map((k) => '`' + k + '`').join(', ')}, created_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`, [c.id, ...cols.map((k) => d[k]), req.user!.id]);
  await audit(req, 'update_characteristics', 'crop', c.id, { before, after: d });
  res.json({ data: await one(db, 'SELECT * FROM crop_characteristics WHERE crop_id = ?', [c.id]) });
}));

crops.get('/:id/requirements', requirePermission('crops.view'), ah(async (req, res) => {
  const c = await getCrop(req, idParam(req));
  res.json({ data: {
    requirements: await one(db, 'SELECT * FROM crop_requirements WHERE crop_id = ?', [c.id]),
    nutrient_requirements: await db.query('SELECT * FROM nutrient_requirements WHERE crop_id = ?', [c.id]),
  } });
}));

// ------------------------------------------------------------------ crop data editing (FR-008)
async function editableCrop(req: Request, id: number) {
  const c = await getCrop(req, id);
  if (c.organization_id == null && !req.user!.isSuperAdmin) throw forbidden('global reference crops can only be edited by a super administrator');
  return c;
}

const REQ_SCHEMA: any = {};
for (const k of ['temp_min_c', 'temp_opt_min_c', 'temp_opt_max_c', 'temp_max_c']) REQ_SCHEMA[k] = { type: 'number', min: -60, max: 60 };
for (const k of ['ph_min', 'ph_opt_min', 'ph_opt_max', 'ph_max']) REQ_SCHEMA[k] = { type: 'number', min: 0, max: 14 };
for (const k of ['rain_min_mm', 'rain_opt_min_mm', 'rain_opt_max_mm', 'rain_max_mm']) REQ_SCHEMA[k] = { type: 'number', min: 0, max: 15000 };
for (const k of ['n_kg_ha', 'p2o5_kg_ha', 'k2o_kg_ha']) REQ_SCHEMA[k] = { type: 'number', min: 0, max: 2000 };
Object.assign(REQ_SCHEMA, { water_need: { type: 'string', enum: ['low', 'medium', 'high'] }, light_need: { type: 'string', enum: ['full_sun', 'partial', 'shade'] },
  soil_textures: { type: 'string' }, frost_tolerant: { type: 'boolean' } });

/** Ranges must be ordered min <= opt_min <= opt_max <= max. */
function checkRanges(d: any) {
  const errs: string[] = [];
  for (const [a, b, c, e] of [['temp_min_c', 'temp_opt_min_c', 'temp_opt_max_c', 'temp_max_c'], ['ph_min', 'ph_opt_min', 'ph_opt_max', 'ph_max'], ['rain_min_mm', 'rain_opt_min_mm', 'rain_opt_max_mm', 'rain_max_mm']]) {
    const v = [d[a], d[b], d[c], d[e]].map((x) => (x == null ? null : Number(x)));
    for (let i = 1; i < 4; i++) if (v[i] != null && v[i - 1] != null && (v[i] as number) < (v[i - 1] as number)) errs.push(`${[a, b, c, e][i]} must be >= ${[a, b, c, e][i - 1]}`);
  }
  if (errs.length) throw badRequest('inconsistent ranges', errs);
}

crops.put('/:id/requirements', requirePermission('crops.edit'), ah(async (req, res) => {
  const c = await editableCrop(req, idParam(req));
  const d = validate<any>(req.body, REQ_SCHEMA, true);
  if ('frost_tolerant' in d) d.frost_tolerant = d.frost_tolerant ? 1 : 0;
  const before = await one<any>(db, 'SELECT * FROM crop_requirements WHERE crop_id = ?', [c.id]);
  checkRanges({ ...(before || {}), ...d });
  if (!before && !('frost_tolerant' in d)) d.frost_tolerant = 0;
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no fields given');
  if (before) await db.query(`UPDATE crop_requirements SET ${cols.map((k) => '`' + k + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE crop_id = ?`, [...cols.map((k) => d[k]), c.id]);
  else await db.query(`INSERT INTO crop_requirements (crop_id, ${cols.map((k) => '`' + k + '`').join(', ')}, created_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`, [c.id, ...cols.map((k) => d[k]), req.user!.id]);
  await audit(req, 'update_requirements', 'crop', c.id, { before, after: d });
  res.json({ data: await one(db, 'SELECT * FROM crop_requirements WHERE crop_id = ?', [c.id]) });
}));

crops.put('/:id/stages', requirePermission('crops.edit'), ah(async (req, res) => {
  const c = await editableCrop(req, idParam(req));
  const stages: any[] = Array.isArray(req.body && req.body.stages) ? req.body.stages : [];
  if (!stages.length || stages.length > 12) throw badRequest('stages must have 1-12 entries');
  const clean = stages.map((st) => validate<any>(st, { stage_name: { type: 'string', required: true, enum: ['initial', 'development', 'mid', 'late', 'other'] },
    duration_days: { type: 'integer', required: true, min: 1, max: 3650 }, kc: { type: 'number', min: 0.05, max: 2 } }));
  await transaction(async (q) => {
    await q.query('DELETE FROM crop_growth_stages WHERE crop_id = ?', [c.id]);
    for (let i = 0; i < clean.length; i++) await q.query('INSERT INTO crop_growth_stages (crop_id, stage_order, stage_name, duration_days, kc, created_by) VALUES (?,?,?,?,?,?)',
      [c.id, i + 1, clean[i].stage_name, clean[i].duration_days, clean[i].kc, req.user!.id]);
    await audit(req, 'update_stages', 'crop', c.id, { after: clean }, q);
  });
  res.json({ data: await db.query('SELECT * FROM crop_growth_stages WHERE crop_id = ? ORDER BY stage_order', [c.id]) });
}));

crops.put('/:id/spacing', requirePermission('crops.edit'), ah(async (req, res) => {
  const c = await editableCrop(req, idParam(req));
  const d = validate<any>(req.body, { system: { type: 'string', required: true, maxLength: 64 }, row_spacing_m: { type: 'number', required: true, min: 0.01, max: 30 },
    plant_spacing_m: { type: 'number', required: true, min: 0.005, max: 30 }, arrangement: { type: 'string', enum: ['rectangular', 'square', 'triangular'] },
    seeds_per_hill: { type: 'integer', min: 1, max: 50 }, germination_pct: { type: 'number', min: 1, max: 100 }, seed_weight_g_per_1000: { type: 'number', min: 0 } });
  await db.query(`INSERT INTO crop_spacing_rules (crop_id, system, row_spacing_m, plant_spacing_m, arrangement, seeds_per_hill, germination_pct, seed_weight_g_per_1000, created_by)
                  VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE row_spacing_m = VALUES(row_spacing_m), plant_spacing_m = VALUES(plant_spacing_m),
                  arrangement = VALUES(arrangement), seeds_per_hill = VALUES(seeds_per_hill), germination_pct = VALUES(germination_pct),
                  seed_weight_g_per_1000 = VALUES(seed_weight_g_per_1000), updated_at = UTC_TIMESTAMP()`,
    [c.id, d.system, d.row_spacing_m, d.plant_spacing_m, d.arrangement || 'rectangular', d.seeds_per_hill || 1, d.germination_pct, d.seed_weight_g_per_1000, req.user!.id]);
  await audit(req, 'update_spacing', 'crop', c.id, { after: d });
  res.json({ data: await db.query('SELECT * FROM crop_spacing_rules WHERE crop_id = ?', [c.id]) });
}));

crops.post('/:id/diseases', requirePermission('crops.edit'), ah(async (req, res) => {
  const c = await editableCrop(req, idParam(req));
  const d = validate<any>(req.body, { disease_name: { type: 'string', required: true }, pathogen: { type: 'string' }, susceptibility: { type: 'string', required: true, enum: ['low', 'medium', 'high'] },
    soil_borne: { type: 'boolean' }, survival_years: { type: 'number', min: 0, max: 50 } });
  const r = await db.query<any>('INSERT INTO crop_diseases (crop_id, disease_name, pathogen, susceptibility, soil_borne, survival_years, created_by) VALUES (?,?,?,?,?,?,?)',
    [c.id, d.disease_name, d.pathogen, d.susceptibility, d.soil_borne ? 1 : 0, d.survival_years, req.user!.id]);
  await audit(req, 'add_disease', 'crop', c.id, { after: d });
  res.status(201).json({ data: { id: r.insertId } });
}));

crops.post('/:id/pests', requirePermission('crops.edit'), ah(async (req, res) => {
  const c = await editableCrop(req, idParam(req));
  const d = validate<any>(req.body, { pest_name: { type: 'string', required: true }, susceptibility: { type: 'string', required: true, enum: ['low', 'medium', 'high'] }, notes: { type: 'string', maxLength: 5000 } });
  const r = await db.query<any>('INSERT INTO crop_pests (crop_id, pest_name, susceptibility, notes, created_by) VALUES (?,?,?,?,?)', [c.id, d.pest_name, d.susceptibility, d.notes, req.user!.id]);
  await audit(req, 'add_pest', 'crop', c.id, { after: d });
  res.status(201).json({ data: { id: r.insertId } });
}));

/** Companion / antagonist relationship (stored once per unordered pair). */
crops.post('/compatibility', requirePermission('crops.edit'), ah(async (req, res) => {
  const d = validate<any>(req.body, { crop_a_id: { type: 'integer', required: true, min: 1 }, crop_b_id: { type: 'integer', required: true, min: 1 },
    score: { type: 'integer', required: true, min: -100, max: 100 }, relationship: { type: 'string', required: true, enum: ['beneficial', 'neutral', 'antagonistic'] },
    reason: { type: 'string', maxLength: 2000 }, source: { type: 'string' } });
  if (d.crop_a_id === d.crop_b_id) throw badRequest('choose two different crops');
  const ca = await getCrop(req, d.crop_a_id), cb = await getCrop(req, d.crop_b_id);
  // the compatibility table is shared, so pairs of two global reference crops stay with the super administrator
  if (ca.organization_id == null && cb.organization_id == null && !req.user!.isSuperAdmin) throw forbidden('pairs of reference crops can only be changed by a super administrator');
  const [a, b] = d.crop_a_id < d.crop_b_id ? [d.crop_a_id, d.crop_b_id] : [d.crop_b_id, d.crop_a_id];
  await db.query('DELETE FROM crop_compatibility WHERE (crop_a_id = ? AND crop_b_id = ?) OR (crop_a_id = ? AND crop_b_id = ?)', [a, b, b, a]);
  await db.query('INSERT INTO crop_compatibility (crop_a_id, crop_b_id, score, relationship, reason, source, created_by) VALUES (?,?,?,?,?,?,?)',
    [a, b, d.score, d.relationship, d.reason, d.source || 'user', req.user!.id]);
  await audit(req, 'set_compatibility', 'crop', `${a}-${b}`, { after: d });
  res.status(201).json({ data: { crop_a_id: a, crop_b_id: b, ...d } });
}));

// ------------------------------------------------------------------ allocations (FR-009)
export const allocations = Router();

allocations.post('/calculate', requirePermission('allocations.view'), ah(async (req, res) => {
  const body = { ...(req.body || {}) };
  // Fill spacing from the crop's open-field rule when not given.
  if (body.crop_id && (body.row_spacing == null || body.plant_spacing == null)) {
    const c = await getCrop(req, Number(body.crop_id));
    const rule = await one<any>(db, "SELECT * FROM crop_spacing_rules WHERE crop_id = ? ORDER BY system = 'open_field' DESC LIMIT 1", [c.id]);
    if (!rule) throw badRequest('crop has no spacing rule; give row_spacing and plant_spacing');
    // Crop spacing is stored in metres; convert when the request is in imperial units.
    const toUser = (m: number) => (body.units === 'imperial' ? m / 0.3048 : m);
    body.row_spacing = body.row_spacing != null ? body.row_spacing : toUser(Number(rule.row_spacing_m));
    body.plant_spacing = body.plant_spacing != null ? body.plant_spacing : toUser(Number(rule.plant_spacing_m));
    body.arrangement = body.arrangement || rule.arrangement;
    body.seeds_per_hill = body.seeds_per_hill || rule.seeds_per_hill;
    if (body.germination_pct == null && rule.germination_pct != null) body.germination_pct = Number(rule.germination_pct);
    if (body.seed_weight_g_per_1000 == null && rule.seed_weight_g_per_1000 != null && Number(rule.seed_weight_g_per_1000) > 0) body.seed_weight_g_per_1000 = Number(rule.seed_weight_g_per_1000);
  }
  try {
    res.json({ data: calculateSpacing(body) });
  } catch (e) {
    if (e instanceof RangeError) throw badRequest(e.message);
    throw e;
  }
}));

allocations.get('/', requirePermission('allocations.view'), ah(async (req, res) => {
  const org = orgScope(req);
  const field = queryId(req, 'field_id');
  res.json({ data: await db.query(
    `SELECT a.*, c.common_name AS crop_name, c.color_hex, v.name AS variety_name, f.name AS field_name, p.code AS plot_code
       FROM crop_allocations a JOIN crops c ON c.id = a.crop_id LEFT JOIN crop_varieties v ON v.id = a.variety_id
       LEFT JOIN fields f ON f.id = a.field_id LEFT JOIN plots p ON p.id = a.plot_id
      WHERE (? IS NULL OR a.organization_id = ?) AND (? IS NULL OR a.field_id = ?) ORDER BY a.planting_date DESC LIMIT 500`,
    [org, org, field, field]) });
}));

allocations.post('/', requirePermission('allocations.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    farm_id: { type: 'integer', required: true, min: 1 }, field_id: { type: 'integer', min: 1 }, plot_id: { type: 'integer', min: 1 },
    crop_id: { type: 'integer', required: true, min: 1 }, variety_id: { type: 'integer', min: 1 },
    allocated_area_m2: { type: 'number', required: true, min: 0.01 }, planting_date: { type: 'date' },
    row_spacing_m: { type: 'number', min: 0.001 }, plant_spacing_m: { type: 'number', min: 0.001 },
  });
  const farm = await getScoped(req, 'farms', d.farm_id, 'farm');
  const crop = await getCrop(req, d.crop_id);
  const warnings: string[] = [];
  let field: any = null;
  if (d.field_id) {
    field = await one<any>(db, 'SELECT * FROM fields WHERE id = ? AND farm_id = ?', [d.field_id, farm.id]);
    if (!field) throw badRequest('field is not part of this farm');
    const used = await one<any>(db, "SELECT COALESCE(SUM(allocated_area_m2),0) AS a FROM crop_allocations WHERE field_id = ? AND status IN ('planned','approved','planted')", [field.id]);
    const capacity = Number(field.usable_area_m2 || field.area_m2 || 0);
    if (capacity && Number(used.a) + d.allocated_area_m2 > capacity * 1.0001) {
      throw badRequest(`allocation exceeds the field's usable area (${capacity} m², ${Number(used.a)} m² already allocated)`);
    }
  }
  if (d.plot_id && !(await one(db, 'SELECT p.id FROM plots p JOIN fields f ON f.id = p.field_id WHERE p.id = ? AND f.farm_id = ?', [d.plot_id, farm.id]))) {
    throw badRequest('plot is not part of this farm');
  }
  let variety: any = null;
  if (d.variety_id) {
    variety = await one<any>(db, 'SELECT * FROM crop_varieties WHERE id = ? AND crop_id = ?', [d.variety_id, crop.id]);
    if (!variety) throw badRequest('variety does not belong to this crop');
  }
  // Harvest estimate = planting date + variety maturity (or crop duration).
  let harvest: string | null = null;
  const days = (variety && variety.maturity_days) || crop.growth_duration_days;
  if (d.planting_date && days && !crop.is_perennial) {
    const t = new Date(d.planting_date + 'T00:00:00Z');
    t.setUTCDate(t.getUTCDate() + days);
    harvest = t.toISOString().slice(0, 10);
  }
  const rule = await one<any>(db, "SELECT * FROM crop_spacing_rules WHERE crop_id = ? ORDER BY system = 'open_field' DESC LIMIT 1", [crop.id]);
  const rs = d.row_spacing_m || (rule && Number(rule.row_spacing_m));
  const ps = d.plant_spacing_m || (rule && Number(rule.plant_spacing_m));
  let population: number | null = null;
  if (rs && ps) population = calculateSpacing({ gross_area: d.allocated_area_m2, row_spacing: rs, plant_spacing: ps, arrangement: rule ? rule.arrangement : 'rectangular' }).population_theoretical;
  else warnings.push('no spacing available: plant population not calculated');
  // Suitability check against the most recent soil test for the field.
  if (field) {
    const soil = await one<any>(db, `SELECT r.ph FROM soil_test_results r JOIN soil_samples s ON s.id = r.soil_sample_id
                                      WHERE s.field_id = ? AND r.ph IS NOT NULL ORDER BY s.sampled_on DESC LIMIT 1`, [field.id]);
    const req2 = await one<any>(db, 'SELECT ph_min, ph_max FROM crop_requirements WHERE crop_id = ?', [crop.id]);
    if (soil && req2 && (Number(soil.ph) < Number(req2.ph_min) || Number(soil.ph) > Number(req2.ph_max))) {
      warnings.push(`soil pH ${soil.ph} is outside ${crop.common_name}'s tolerated range ${req2.ph_min}-${req2.ph_max}`);
    }
  }
  const id = await transaction(async (q) => {
    const r = await q.query<any>(
      `INSERT INTO crop_allocations (organization_id, farm_id, field_id, plot_id, crop_id, variety_id, allocated_area_m2, planting_date,
                                     expected_harvest_date, row_spacing_m, plant_spacing_m, plant_population, status, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'planned', ?)`,
      [farm.organization_id, farm.id, d.field_id, d.plot_id, crop.id, d.variety_id, d.allocated_area_m2, d.planting_date, harvest, rs, ps, population, req.user!.id]);
    await audit(req, 'create', 'crop_allocation', r.insertId, { after: d, orgId: farm.organization_id }, q);
    return r.insertId;
  });
  res.status(201).json({ data: { ...(await one(db, 'SELECT * FROM crop_allocations WHERE id = ?', [id])), warnings } });
}));

/** Planting date + maturity days; null for perennials or missing inputs (pure; exported for tests). */
export function expectedHarvest(planting: string | null | undefined, days: number | null | undefined, perennial: boolean): string | null {
  if (!planting || !days || perennial) return null;
  const t = new Date(String(planting).slice(0, 10) + 'T00:00:00Z');
  if (isNaN(t.getTime())) return null;
  t.setUTCDate(t.getUTCDate() + Number(days));
  return t.toISOString().slice(0, 10);
}

/**
 * FR-009 allocation history for a field or plot: every allocation over time (including cancelled ones)
 * plus the status changes recorded in the audit log.
 */
allocations.get('/history', requirePermission('allocations.view'), ah(async (req, res) => {
  const fieldId = queryId(req, 'field_id');
  const plotId = queryId(req, 'plot_id');
  if (!fieldId && !plotId) throw badRequest('give field_id or plot_id');
  let target: any;
  if (plotId) {
    const plot = await one<any>(db, 'SELECT p.*, f.farm_id FROM plots p JOIN fields f ON f.id = p.field_id WHERE p.id = ?', [plotId]);
    if (!plot) throw notFound('plot');
    await getScoped(req, 'farms', plot.farm_id, 'plot');
    target = { type: 'plot', id: plot.id, code: plot.code, field_id: plot.field_id };
  } else {
    const field = await getScoped(req, 'fields', fieldId!, 'field');
    target = { type: 'field', id: field.id, code: field.code, name: field.name };
  }
  const rows = await db.query<any[]>(
    `SELECT a.id, a.field_id, a.plot_id, a.crop_id, a.allocated_area_m2, a.planting_date, a.expected_harvest_date, a.plant_population, a.status, a.created_at,
            c.common_name AS crop_name, c.color_hex, f.scientific_name AS family, v.name AS variety_name, p.code AS plot_code,
            (SELECT SUM(y.yield_kg) / NULLIF(SUM(y.area_m2), 0) * 10 FROM yield_measurements y WHERE y.allocation_id = a.id) AS measured_t_ha
       FROM crop_allocations a JOIN crops c ON c.id = a.crop_id JOIN crop_families f ON f.id = c.family_id
       LEFT JOIN crop_varieties v ON v.id = a.variety_id LEFT JOIN plots p ON p.id = a.plot_id
      WHERE ${plotId ? 'a.plot_id = ?' : 'a.field_id = ?'} ORDER BY COALESCE(a.planting_date, DATE(a.created_at)), a.id`, [target.id]);
  const events = rows.length ? await db.query<any[]>(
    `SELECT l.entity_id, l.action, l.created_at, u.username FROM audit_logs l LEFT JOIN users u ON u.id = l.user_id
      WHERE l.entity_type = 'crop_allocation' AND l.entity_id IN (?) ORDER BY l.id`, [rows.map((r) => String(r.id))]) : [];
  res.json({ data: { target, allocations: rows.map((r) => ({ ...r, measured_t_ha: r.measured_t_ha == null ? null : Math.round(Number(r.measured_t_ha) * 1000) / 1000,
    events: events.filter((e) => e.entity_id === String(r.id)).map((e) => ({ action: e.action, at: e.created_at, by: e.username })) })) } });
}));

/**
 * FR-009 allocation comparison: existing allocations and/or unsaved alternatives side by side.
 * Reference yield = best potential (variety, else best variety of the crop) x 0.75 attainable fraction; it is a
 * planning figure, distinct from AI predictions and from measured yields, which are reported separately.
 */
allocations.post('/compare', requirePermission('allocations.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, { allocation_ids: { type: 'array' }, alternatives: { type: 'array' } });
  const ids: number[] = (d.allocation_ids || []).map(Number);
  const alts: any[] = d.alternatives || [];
  if (ids.length + alts.length < 2 || ids.length + alts.length > 8) throw badRequest('compare 2-8 options');
  const items: any[] = [];
  for (const id of ids) {
    if (!Number.isInteger(id) || id < 1) throw badRequest('allocation_ids must be ids');
    const a = await getScoped(req, 'crop_allocations', id, 'allocation');
    items.push({ source: 'allocation', allocation_id: a.id, status: a.status, farm_id: a.farm_id, field_id: a.field_id, plot_id: a.plot_id, crop_id: a.crop_id,
      variety_id: a.variety_id, area_m2: Number(a.allocated_area_m2), planting_date: a.planting_date ? String(a.planting_date).slice(0, 10) : null,
      row_spacing_m: a.row_spacing_m == null ? null : Number(a.row_spacing_m), plant_spacing_m: a.plant_spacing_m == null ? null : Number(a.plant_spacing_m) });
  }
  for (const raw of alts) {
    const x = validate<any>(raw, { crop_id: { type: 'integer', required: true, min: 1 }, variety_id: { type: 'integer', min: 1 }, area_m2: { type: 'number', required: true, min: 0.01 },
      planting_date: { type: 'date' }, field_id: { type: 'integer', min: 1 }, row_spacing_m: { type: 'number', min: 0.001 }, plant_spacing_m: { type: 'number', min: 0.001 },
      price_per_t: { type: 'number', min: 0 }, cost_per_ha: { type: 'number', min: 0 }, label: { type: 'string' } });
    if (x.field_id) await getScoped(req, 'fields', x.field_id, 'field');
    items.push({ source: 'alternative', ...x });
  }
  const out = [];
  for (const it of items) {
    const crop = await getCrop(req, it.crop_id);
    const warnings: string[] = [];
    let variety: any = null;
    if (it.variety_id) {
      variety = await one<any>(db, 'SELECT * FROM crop_varieties WHERE id = ? AND crop_id = ?', [it.variety_id, crop.id]);
      if (!variety) throw badRequest(`variety ${it.variety_id} does not belong to ${crop.common_name}`);
    }
    const rule = await one<any>(db, "SELECT * FROM crop_spacing_rules WHERE crop_id = ? ORDER BY system = 'open_field' DESC LIMIT 1", [crop.id]);
    const rs = it.row_spacing_m || (rule && Number(rule.row_spacing_m)), ps = it.plant_spacing_m || (rule && Number(rule.plant_spacing_m));
    const population = rs && ps ? calculateSpacing({ gross_area: it.area_m2, row_spacing: rs, plant_spacing: ps, arrangement: rule ? rule.arrangement : 'rectangular' }).population_theoretical : null;
    if (!population) warnings.push('no spacing: population not calculated');
    const days = (variety && variety.maturity_days) || crop.growth_duration_days;
    const harvest = expectedHarvest(it.planting_date, days, !!crop.is_perennial);
    const potential = variety && variety.potential_yield_t_ha != null ? Number(variety.potential_yield_t_ha)
      : Number(((await one<any>(db, 'SELECT MAX(potential_yield_t_ha) AS p FROM crop_varieties WHERE crop_id = ?', [crop.id])) || {}).p) || null;
    const refYield = potential ? Math.round(potential * 0.75 * 1000) / 1000 : null;
    const areaHa = it.area_m2 / 10000;
    const fieldId = it.field_id || null;
    if (fieldId) {
      const soil = await one<any>(db, `SELECT r.ph FROM soil_test_results r JOIN soil_samples s ON s.id = r.soil_sample_id WHERE s.field_id = ? AND r.ph IS NOT NULL ORDER BY s.sampled_on DESC LIMIT 1`, [fieldId]);
      const rq = await one<any>(db, 'SELECT ph_min, ph_max FROM crop_requirements WHERE crop_id = ?', [crop.id]);
      if (soil && rq && rq.ph_min != null && (Number(soil.ph) < Number(rq.ph_min) || Number(soil.ph) > Number(rq.ph_max))) warnings.push(`soil pH ${Number(soil.ph)} outside ${rq.ph_min}-${rq.ph_max}`);
      // rotation: same family on this field within the family's gap (counted in allocations, one per season)
      const prev = await db.query<any[]>(`SELECT a.id, c.common_name, c.family_id FROM crop_allocations a JOIN crops c ON c.id = a.crop_id
                                           WHERE a.field_id = ? AND a.status <> 'cancelled' AND (? IS NULL OR a.id <> ?) AND (? IS NULL OR a.planting_date < ?)
                                           ORDER BY a.planting_date DESC LIMIT 10`, [fieldId, it.allocation_id || null, it.allocation_id || null, it.planting_date || null, it.planting_date || null]);
      const gap = Number(crop.family_gap_seasons || 0);
      const clash = prev.slice(0, gap).find((p) => p.family_id === crop.family_id);
      if (clash) warnings.push(`rotation: ${clash.common_name} (same family) grown here within the last ${gap} season(s)`);
    }
    let predicted: any = null, measured: any = null, economics: any = null;
    if (it.allocation_id) {
      const pr = await one<any>(db, `SELECT p.output_data, p.created_at FROM ai_predictions p WHERE p.task = 'yield_prediction' AND p.input_refs LIKE ? ORDER BY p.id DESC LIMIT 1`,
        [`%"allocation_id":${it.allocation_id}%`]);
      if (pr) { const o = JSON.parse(pr.output_data); predicted = { yield_t_ha: o.result && o.result.yield_t_ha, interval_t_ha: o.result && o.result.interval_t_ha, model: `${o.model_code} ${o.model_version}`, at: pr.created_at }; }
      const m = await one<any>(db, 'SELECT SUM(yield_kg) AS kg, SUM(area_m2) AS area FROM yield_measurements WHERE allocation_id = ?', [it.allocation_id]);
      if (m && m.area) measured = { yield_t_ha: Math.round((Number(m.kg) / Number(m.area)) * 10 * 1000) / 1000 };
      const ex = await one<any>(db, 'SELECT SUM(amount) AS s FROM farm_expenses WHERE allocation_id = ?', [it.allocation_id]);
      const rv = await one<any>(db, 'SELECT SUM(amount) AS s FROM farm_revenues WHERE allocation_id = ?', [it.allocation_id]);
      if ((ex && ex.s != null) || (rv && rv.s != null)) economics = { basis: 'recorded', revenue: Number((rv && rv.s) || 0), expenses: Number((ex && ex.s) || 0), gross_margin: Number((rv && rv.s) || 0) - Number((ex && ex.s) || 0) };
    } else if (it.price_per_t != null && refYield != null) {
      const revenue = refYield * areaHa * it.price_per_t, cost = (it.cost_per_ha || 0) * areaHa;
      economics = { basis: 'estimate (reference yield x price - cost)', revenue: Math.round(revenue * 100) / 100, expenses: Math.round(cost * 100) / 100, gross_margin: Math.round((revenue - cost) * 100) / 100 };
    }
    out.push({ ...it, label: it.label || `${crop.common_name}${variety ? ' · ' + variety.name : ''}`, crop_name: crop.common_name, variety_name: variety ? variety.name : null,
      family: crop.family, row_spacing_m: rs || null, plant_spacing_m: ps || null, plant_population: population, density_per_m2: population ? Math.round((population / it.area_m2) * 100) / 100 : null,
      expected_harvest_date: harvest, growth_days: days || null, reference_yield_t_ha: refYield, reference_production_t: refYield != null ? Math.round(refYield * areaHa * 1000) / 1000 : null,
      predicted, measured, economics, warnings });
  }
  res.json({ data: { items: out, notes: ['Reference yield = best recorded potential x 0.75 attainable fraction (planning figure).',
    'Predicted yield (AI) and measured yield are shown separately and never mixed.'] } });
}));

/** Lifecycle: planned -> approved -> planted -> harvested; any open state may be cancelled. Approved can go back to planned for rework. */
export const ALLOCATION_TRANSITIONS: Record<string, string[]> = {
  planned: ['approved', 'cancelled'], approved: ['planned', 'planted', 'cancelled'], planted: ['harvested', 'cancelled'], harvested: [], cancelled: [],
};

allocations.put('/:id/status', requirePermission('allocations.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const a = await getScoped(req, 'crop_allocations', id, 'allocation');
  const d = validate<any>(req.body, { status: { type: 'string', required: true, enum: ['planned', 'approved', 'planted', 'harvested', 'cancelled'] } });
  if (d.status === 'approved' && !req.user!.isSuperAdmin && !req.user!.permissions.has('allocations.approve')) throw forbidden('needs allocations.approve');
  if ((ALLOCATION_TRANSITIONS[a.status] || []).indexOf(d.status) < 0) throw badRequest(`cannot change an allocation from ${a.status} to ${d.status}`);
  await db.query('UPDATE crop_allocations SET status = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [d.status, id]);
  await audit(req, `status_${d.status}`, 'crop_allocation', id, { before: { status: a.status }, after: d, orgId: a.organization_id });
  res.json({ data: { id, status: d.status } });
}));
