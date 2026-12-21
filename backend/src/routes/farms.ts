import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Router } from 'express';
import { config } from '../config';
import { db, one, transaction } from '../db';
import { ah, badRequest, idParam, notFound, validate } from '../http';
import { distanceOutside, geometryArea, geometryLength, validateGeoJSON } from '../lib/geo';
import { audit } from '../middleware/audit';
import { hasPermission, requirePermission } from '../middleware/auth';
import { crudRouter, getScoped } from './crud';

const FARM_TYPES = ['open_field', 'vegetable', 'greenhouse', 'polyhouse', 'hydroponic', 'aquaponic', 'vertical', 'rooftop',
  'orchard', 'cereal', 'agroforestry', 'mixed', 'research'] as const;

const farms = Router();

/** Parse and validate a GeoJSON polygon given as object or string; returns [json, area_m2]. */
export function polygonInput(v: any, label = 'boundary'): [string, number, number] {
  let g = typeof v === 'string' ? safeParse(v) : v;
  if (g && g.type === 'Feature') g = g.geometry;
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) throw badRequest(`${label} must be a GeoJSON Polygon or MultiPolygon`);
  const check = validateGeoJSON(g);
  if (!check.valid) throw badRequest(`${label} is not valid GeoJSON`, check.errors);
  return [JSON.stringify(g), geometryArea(g), geometryLength(g)];
}
function safeParse(s: string) { try { return JSON.parse(s); } catch { throw badRequest('invalid JSON geometry'); } }

/** Fields must lie inside the farm's current boundary (1 m tolerance for hand-drawn and GPS edges). No farm boundary: no check. */
const FIELD_OUTSIDE_TOLERANCE_M = 1;
async function assertFieldInsideFarm(farmId: number, fieldGeo: string) {
  const b = await one<any>(db, 'SELECT geojson FROM farm_boundaries WHERE farm_id = ? AND is_current = 1', [farmId]);
  if (!b) return;
  let farmGeo = JSON.parse(b.geojson);
  if (farmGeo && farmGeo.type === 'Feature') farmGeo = farmGeo.geometry;
  const out = distanceOutside(JSON.parse(fieldGeo), farmGeo);
  if (out > FIELD_OUTSIDE_TOLERANCE_M) {
    throw badRequest(`the field boundary reaches ${out.toFixed(1)} m outside the farm boundary; draw it inside the farm, or update the farm boundary first`);
  }
}

// Field routes go before the generic /:id handlers.
farms.get('/:id/fields', requirePermission('fields.view'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const rows = await db.query(
    `SELECT f.*, (SELECT COUNT(*) FROM plots p WHERE p.field_id = f.id) AS plot_count,
            (SELECT c.common_name FROM crop_allocations a JOIN crops c ON c.id = a.crop_id
              WHERE a.field_id = f.id AND a.status IN ('planned','approved','planted') ORDER BY a.planting_date DESC LIMIT 1) AS current_crop
       FROM fields f WHERE f.farm_id = ? ORDER BY f.code`, [farm.id]);
  res.json({ data: rows });
}));

farms.post('/:id/fields', requirePermission('fields.create'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const d = validate<any>(req.body, {
    code: { type: 'string', required: true, maxLength: 64 },
    name: { type: 'string', required: true },
    field_type: { type: 'string', maxLength: 64 },
    parcel_id: { type: 'integer', min: 1 },
    parent_field_id: { type: 'integer', min: 1 },
    status: { type: 'string', enum: ['planned', 'fallow', 'prepared', 'planted', 'harvested', 'inactive'] },
    area_m2: { type: 'number', min: 0 },
    unusable_area_m2: { type: 'number', min: 0 },
    boundary: { type: 'object' },
  });
  let geo: string | null = null;
  let area = d.area_m2 || null;
  if (d.boundary) { const p = polygonInput(d.boundary); geo = p[0]; area = p[1]; await assertFieldInsideFarm(farm.id, geo); }
  if (area == null) throw badRequest('give a boundary polygon or area_m2');
  const usable = Math.max(area - (d.unusable_area_m2 || 0), 0);
  const id = await transaction(async (q) => {
    for (const [col, table] of [['parcel_id', 'land_parcels'], ['parent_field_id', 'fields']]) {
      if (d[col] && !(await one(q, `SELECT id FROM ${table} WHERE id = ? AND farm_id = ?`, [d[col], farm.id]))) throw badRequest(`${col} is not part of this farm`);
    }
    const r = await q.query<any>(
      `INSERT INTO fields (organization_id, farm_id, parcel_id, parent_field_id, code, name, field_type, area_m2, usable_area_m2, status, boundary_geojson, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [farm.organization_id, farm.id, d.parcel_id, d.parent_field_id, d.code, d.name, d.field_type, area.toFixed(2), usable.toFixed(2),
        d.status || 'planned', geo, req.user!.id]).catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest('field code already used on this farm'); throw e; });
    await audit(req, 'create', 'field', r.insertId, { after: { ...d, area_m2: area }, orgId: farm.organization_id }, q);
    return r.insertId;
  });
  res.status(201).json({ data: await one(db, 'SELECT * FROM fields WHERE id = ?', [id]) });
}));

const FIELD_STATUS = ['planned', 'fallow', 'prepared', 'planted', 'harvested', 'inactive'];

/** Edit a field (FR-004: identification, classification, status, boundary). A new boundary recomputes the area. */
farms.put('/:id/fields/:fieldId', requirePermission('fields.edit'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const fieldId = Number(req.params.fieldId);
  const before = await one<any>(db, 'SELECT * FROM fields WHERE id = ? AND farm_id = ?', [fieldId, farm.id]);
  if (!before) throw notFound('field');
  const d = validate<any>(req.body, {
    code: { type: 'string', required: true, maxLength: 64 }, name: { type: 'string', required: true },
    field_type: { type: 'string', maxLength: 64 }, parcel_id: { type: 'integer', min: 1 }, parent_field_id: { type: 'integer', min: 1 },
    status: { type: 'string', required: true, enum: FIELD_STATUS }, area_m2: { type: 'number', min: 0 }, unusable_area_m2: { type: 'number', min: 0 },
    boundary: { type: 'object' },
  }, true);
  if (!Object.keys(d).length) throw badRequest('no updatable fields given');
  const set: Record<string, any> = {};
  for (const k of ['code', 'name', 'field_type', 'parcel_id', 'parent_field_id', 'status']) if (k in d) set[k] = d[k];
  let area = Number(before.area_m2);
  if (d.boundary) { const p = polygonInput(d.boundary); await assertFieldInsideFarm(farm.id, p[0]); set.boundary_geojson = p[0]; area = p[1]; set.area_m2 = area.toFixed(2); }
  else if (d.area_m2 != null) {
    if (before.boundary_geojson) throw badRequest('area comes from the boundary; draw a new boundary to change it');
    area = d.area_m2; set.area_m2 = area.toFixed(2);
  }
  if ('unusable_area_m2' in d || set.area_m2) {
    const unusable = 'unusable_area_m2' in d ? (d.unusable_area_m2 || 0) : Math.max(Number(before.area_m2) - Number(before.usable_area_m2), 0);
    if (unusable > area) throw badRequest('unusable area is larger than the field');
    set.usable_area_m2 = (area - unusable).toFixed(2);
  }
  await transaction(async (q) => {
    if (set.parcel_id && !(await one(q, 'SELECT id FROM land_parcels WHERE id = ? AND farm_id = ?', [set.parcel_id, farm.id]))) throw badRequest('parcel_id is not part of this farm');
    if (set.parent_field_id) {
      // the parent must be on this farm and must not be this field or one of its descendants
      let cur: any = set.parent_field_id;
      for (let depth = 0; cur; depth++) {
        if (cur === fieldId || depth > 50) throw badRequest('a field cannot be its own parent or the parent of its parent');
        const row = await one<any>(q, 'SELECT parent_field_id FROM fields WHERE id = ? AND farm_id = ?', [cur, farm.id]);
        if (!row) throw badRequest('parent_field_id is not part of this farm');
        cur = row.parent_field_id;
      }
    }
    if (set.usable_area_m2 != null) {
      const used = await one<any>(q, `SELECT COALESCE(SUM(allocated_area_m2), 0) AS a FROM crop_allocations WHERE field_id = ? AND plot_id IS NULL AND status IN ('planned','approved','planted')`, [fieldId]);
      if (Number(used.a) > Number(set.usable_area_m2) + 0.01) throw badRequest(`active allocations use ${Number(used.a)} m²; the usable area cannot go below that`);
    }
    const cols = Object.keys(set);
    await q.query(`UPDATE fields SET ${cols.map((c) => '`' + c + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((c) => set[c]), fieldId]);
    const { boundary_geojson: _g, ...beforeShort } = before;
    await audit(req, before.status !== set.status && set.status ? 'status_change' : 'update', 'field', fieldId,
      { before: beforeShort, after: { ...d, boundary: d.boundary ? 'new polygon' : undefined }, orgId: farm.organization_id }, q);
  }).catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest('field code already used on this farm'); throw e; });
  res.json({ data: await one(db, 'SELECT * FROM fields WHERE id = ?', [fieldId]) });
}));

/** Field history (FR-004): every crop allocation over time and every recorded change. */
farms.get('/:id/fields/:fieldId/history', requirePermission('fields.view'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const field = await one<any>(db, 'SELECT id, code, name, area_m2, usable_area_m2, status, created_at FROM fields WHERE id = ? AND farm_id = ?', [Number(req.params.fieldId), farm.id]);
  if (!field) throw notFound('field');
  const [allocations, changes, plots] = await Promise.all([
    db.query(`SELECT a.id, a.plot_id, p.code AS plot_code, c.common_name AS crop, v.name AS variety, a.allocated_area_m2, a.planting_date, a.expected_harvest_date, a.status,
                     (SELECT MAX(h.harvested_on) FROM harvest_records h WHERE h.allocation_id = a.id) AS harvested_on
                FROM crop_allocations a JOIN crops c ON c.id = a.crop_id LEFT JOIN crop_varieties v ON v.id = a.variety_id LEFT JOIN plots p ON p.id = a.plot_id
               WHERE a.field_id = ? OR a.plot_id IN (SELECT id FROM plots WHERE field_id = ?)
               ORDER BY COALESCE(a.planting_date, a.created_at) DESC, a.id DESC LIMIT 500`, [field.id, field.id]),
    // change details come from the audit log, so they need audit.view
    hasPermission(req.user, 'audit.view')
      ? db.query(`SELECT l.id, l.action, l.created_at, u.username, l.after_data FROM audit_logs l LEFT JOIN users u ON u.id = l.user_id
                   WHERE l.entity_type = 'field' AND l.entity_id = ? ORDER BY l.id DESC LIMIT 200`, [field.id])
      : Promise.resolve([]),
    db.query('SELECT COUNT(*) AS n FROM plots WHERE field_id = ?', [field.id]),
  ]);
  res.json({ data: { field, plots: Number((plots as any[])[0].n), allocations, changes } });
}));

/**
 * Land utilisation history (FR-003): per year, how much of each field's usable area carried a crop
 * (allocations planted or planned that year, excluding cancelled/superseded ones).
 */
farms.get('/:id/land-utilization', requirePermission('fields.view'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const rows = await db.query<any[]>(
    `SELECT f.id AS field_id, f.code, f.name, f.usable_area_m2, f.parcel_id, YEAR(a.planting_date) AS year,
            SUM(a.allocated_area_m2) AS allocated_m2, COUNT(a.id) AS allocations, GROUP_CONCAT(DISTINCT c.common_name ORDER BY c.common_name SEPARATOR ', ') AS crops
       FROM fields f
       JOIN crop_allocations a ON (a.field_id = f.id OR a.plot_id IN (SELECT id FROM plots WHERE field_id = f.id))
                               AND a.planting_date IS NOT NULL AND a.status NOT IN ('cancelled', 'superseded')
       JOIN crops c ON c.id = a.crop_id
      WHERE f.farm_id = ?
      GROUP BY f.id, f.code, f.name, f.usable_area_m2, f.parcel_id, YEAR(a.planting_date)
      ORDER BY year DESC, f.code`, [farm.id]);
  const out = rows.map((r) => ({ ...r, allocated_m2: Number(r.allocated_m2), usable_area_m2: Number(r.usable_area_m2),
    // above 100 % means more than one crop on the same land in a year (sequential or intercropped)
    utilization_pct: Number(r.usable_area_m2) > 0 ? Math.round((Number(r.allocated_m2) / Number(r.usable_area_m2)) * 1000) / 10 : null }));
  const years = Array.from(new Set(out.map((r) => r.year))).sort((a, b) => b - a);
  const total = await one<any>(db, 'SELECT COALESCE(SUM(usable_area_m2), 0) AS u FROM fields WHERE farm_id = ? AND parent_field_id IS NULL', [farm.id]);
  const byYear = years.map((y) => {
    const ys = out.filter((r) => r.year === y);
    const alloc = ys.reduce((t, r) => t + r.allocated_m2, 0);
    return { year: y, fields_cropped: ys.length, allocated_m2: Math.round(alloc), usable_m2: Number(total.u),
      cropping_intensity_pct: Number(total.u) > 0 ? Math.round((alloc / Number(total.u)) * 1000) / 10 : null };
  });
  res.json({ data: { by_year: byYear, by_field: out, note: 'Cropping intensity above 100% means land carried more than one crop in the year.' } });
}));

/** Save a new farm boundary version (FR-002 boundary management + history). */
farms.put('/:id/boundary', requirePermission('farms.edit'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const [geo, area, perimeter] = polygonInput(req.body && req.body.boundary);
  const v = await transaction(async (q) => {
    const last = await one<any>(q, 'SELECT MAX(version_no) AS v FROM farm_boundaries WHERE farm_id = ? FOR UPDATE', [farm.id]);
    const version = ((last && last.v) || 0) + 1;
    await q.query('UPDATE farm_boundaries SET is_current = 0 WHERE farm_id = ?', [farm.id]);
    await q.query(`INSERT INTO farm_boundaries (organization_id, farm_id, version_no, crs, geojson, area_m2, perimeter_m, is_current, source, created_by)
                   VALUES (?, ?, ?, 'EPSG:4326', ?, ?, ?, 1, ?, ?)`,
      [farm.organization_id, farm.id, version, geo, area.toFixed(2), perimeter.toFixed(2), String(req.body.source || 'drawn').slice(0, 64), req.user!.id]);
    await q.query('UPDATE farms SET total_area_m2 = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [area.toFixed(2), farm.id]);
    await audit(req, 'update_boundary', 'farm', farm.id, { after: { version, area_m2: area }, orgId: farm.organization_id }, q);
    return version;
  });
  res.json({ data: { version_no: v, area_m2: Math.round(area * 100) / 100, perimeter_m: Math.round(perimeter * 100) / 100 } });
}));

farms.get('/:id/boundary', requirePermission('farms.view'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  res.json({ data: await db.query('SELECT id, version_no, area_m2, perimeter_m, is_current, source, geojson, created_at FROM farm_boundaries WHERE farm_id = ? ORDER BY version_no DESC', [farm.id]) });
}));

// ------------------------------------------------------------------ farm photographs (FR-002)
const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
const PHOTO_MAX_COUNT = 60;
const PHOTO_TYPES: { ext: string; mime: string; test: (b: Buffer) => boolean }[] = [
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', mime: 'image/png', test: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
];
const photoDir = (farmId: number) => path.join(config.storageDir, 'photos', 'farms', String(farmId));
const photoList = (farm: any): any[] => { try { return farm.photo_paths ? JSON.parse(farm.photo_paths) : []; } catch { return []; } };

farms.get('/:id/photos', requirePermission('farms.view'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  res.json({ data: photoList(farm).map((p) => ({ ...p, url: `/api/v1/farms/${farm.id}/photos/${p.file}` })) });
}));

/** Upload one photo as base64. The file type is decided from its bytes, never from its name. */
farms.post('/:id/photos', requirePermission('farms.edit'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const d = validate<any>(req.body, { data_base64: { type: 'string', required: true, maxLength: 12_000_000 }, caption: { type: 'string', maxLength: 300 },
    taken_on: { type: 'date' } });
  const bytes = Buffer.from(d.data_base64.replace(/^data:[^,]*,/, ''), 'base64');
  if (!bytes.length) throw badRequest('empty image');
  if (bytes.length > PHOTO_MAX_BYTES) throw badRequest('photo is larger than 8 MB');
  const type = PHOTO_TYPES.find((t) => t.test(bytes));
  if (!type) throw badRequest('only JPEG, PNG or WebP photos are accepted');
  const list = photoList(farm);
  if (list.length >= PHOTO_MAX_COUNT) throw badRequest(`a farm can hold at most ${PHOTO_MAX_COUNT} photos`);
  const file = `${crypto.randomBytes(12).toString('hex')}.${type.ext}`; // server-chosen name
  fs.mkdirSync(photoDir(farm.id), { recursive: true });
  fs.writeFileSync(path.join(photoDir(farm.id), file), bytes);
  const entry = { file, mime: type.mime, bytes: bytes.length, caption: d.caption || null, taken_on: d.taken_on || null, uploaded_at: new Date().toISOString(), uploaded_by: req.user!.id };
  try {
    await transaction(async (q) => {
      // re-read under the transaction so concurrent uploads do not drop each other
      const cur = await one<any>(q, 'SELECT photo_paths FROM farms WHERE id = ? FOR UPDATE', [farm.id]);
      const next = [...photoList(cur), entry];
      await q.query('UPDATE farms SET photo_paths = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [JSON.stringify(next), farm.id]);
      await audit(req, 'add_photo', 'farm', farm.id, { after: { file, bytes: bytes.length, caption: entry.caption }, orgId: farm.organization_id }, q);
    });
  } catch (e) { fs.unlink(path.join(photoDir(farm.id), file), () => undefined); throw e; }
  res.status(201).json({ data: { ...entry, url: `/api/v1/farms/${farm.id}/photos/${file}` } });
}));

farms.get('/:id/photos/:file', requirePermission('farms.view'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const file = String(req.params.file);
  const entry = /^[a-f0-9]{24}\.(jpg|png|webp)$/.test(file) ? photoList(farm).find((p) => p.file === file) : null;
  if (!entry) throw notFound('photo');
  const full = path.join(photoDir(farm.id), file);
  if (!fs.existsSync(full)) throw notFound('photo file');
  res.setHeader('Content-Type', entry.mime);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Content-Disposition', `inline; filename="${file}"`);
  fs.createReadStream(full).pipe(res);
}));

farms.delete('/:id/photos/:file', requirePermission('farms.edit'), ah(async (req, res) => {
  const farm = await getScoped(req, 'farms', idParam(req), 'farm');
  const file = String(req.params.file);
  await transaction(async (q) => {
    const cur = await one<any>(q, 'SELECT photo_paths FROM farms WHERE id = ? FOR UPDATE', [farm.id]);
    const list = photoList(cur);
    if (!list.some((p) => p.file === file)) throw notFound('photo');
    await q.query('UPDATE farms SET photo_paths = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [JSON.stringify(list.filter((p) => p.file !== file)), farm.id]);
    await audit(req, 'delete_photo', 'farm', farm.id, { before: { file }, orgId: farm.organization_id }, q);
  });
  fs.unlink(path.join(photoDir(farm.id), file), () => undefined);
  res.status(204).end();
}));

farms.use('/', crudRouter({
  table: 'farms', entity: 'farm', module: 'farms', searchColumn: 'name', orderBy: 't.name',
  filters: ['farm_type', 'status', 'branch_id'],
  parents: { branch_id: 'organization_branches' },
  schema: {
    code: { type: 'string', required: true, maxLength: 64, pattern: /^[A-Za-z0-9_-]+$/ },
    name: { type: 'string', required: true },
    farm_type: { type: 'string', required: true, enum: FARM_TYPES },
    branch_id: { type: 'integer', min: 1 },
    owner_name: { type: 'string' },
    ownership_type: { type: 'string', maxLength: 64 },
    address: { type: 'string', maxLength: 2000 },
    latitude: { type: 'number', min: -90, max: 90 },
    longitude: { type: 'number', min: -180, max: 180 },
    elevation_m: { type: 'number', min: -500, max: 9000 },
    total_area_m2: { type: 'number', min: 0 },
    status: { type: 'string', enum: ['active', 'inactive', 'archived'] },
    description: { type: 'string', maxLength: 5000 },
  },
}));

export default farms;
