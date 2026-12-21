/**
 * Organisation branches (FR-001), land parcels + terrain/slope (FR-003), plots and
 * field subdivision (FR-004), aquaponics (FR-015) and orchard layout (FR-017).
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Router } from 'express';
import { LayoutDocument, LayoutObject } from '../../../shared/layout';
import { config } from '../config';
import { db, one, transaction } from '../db';
import { ah, badRequest, forbidden, idParam, notFound, validate, queryId } from '../http';
import { aquaponicSizing } from '../lib/aquaponics';
import { orchardLayout, pollinationCheck } from '../lib/orchard';
import { subdividePolygon } from '../lib/subdivide';
import { readGeoTiff } from '../lib/geotiff';
import { rasterCrs, rasterToGrid } from '../lib/raster';
import { Grid, parseAsciiGrid, terrainForLayout, terrainStats } from '../lib/terrain';
import { audit } from '../middleware/audit';
import { hasPermission, orgScope, requirePermission } from '../middleware/auth';
import { crudRouter, getScoped } from './crud';
import { polygonInput } from './farms';

/** Boundary given as GeoJSON object -> validated text + area. */
const withBoundary = (col: string, areaCol: string | null) => (d: any) => {
  if (d.boundary !== undefined) {
    if (d.boundary === null) d[col] = null;
    else {
      const [geo, area] = polygonInput(d.boundary);
      d[col] = geo;
      if (areaCol) d[areaCol] = Math.round(area * 100) / 100;
    }
    delete d.boundary;
  }
  return d;
};

// ------------------------------------------------------------------ branches
export const branches = crudRouter({
  table: 'organization_branches', entity: 'organization_branch', module: 'organizations', searchColumn: 'name', orderBy: 't.name',
  schema: { code: { type: 'string', required: true, maxLength: 64, pattern: /^[A-Za-z0-9_-]+$/ }, name: { type: 'string', required: true },
    address: { type: 'string', maxLength: 2000 }, is_active: { type: 'boolean' } },
  prepare: (d) => { if ('is_active' in d) d.is_active = d.is_active ? 1 : 0; return d; },
});

// ------------------------------------------------------------------ parcels & terrain
export const parcels = Router();

parcels.post('/terrain/analyze', requirePermission('land.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    asc: { type: 'string', maxLength: 25_000_000 }, geotiff_base64: { type: 'string', maxLength: 25_000_000 }, source_crs: { type: 'string', maxLength: 64 },
    cellsize_m: { type: 'number', min: 0.01 },
    parcel_id: { type: 'integer', min: 1 }, farm_id: { type: 'integer', min: 1 }, name: { type: 'string' }, max_side: { type: 'integer', min: 8, max: 256 },
  });
  if (!!d.asc === !!d.geotiff_base64) throw badRequest('give either asc (ESRI ASCII grid) or geotiff_base64');
  let grid: Grid;
  let cellM: number;
  const warnings: string[] = [];
  let fileBytes: Buffer;
  let ext = 'asc';
  let crsCode = 'local';
  if (d.asc) {
    try { grid = parseAsciiGrid(d.asc); } catch (e) { throw badRequest((e as Error).message); }
    const degrees = Math.abs(grid.xll) <= 180 && Math.abs(grid.yll) <= 90 && grid.cellsize < 0.01;
    if (degrees && !d.cellsize_m) throw badRequest('grid appears to be in degrees: give cellsize_m (cell size in metres)');
    cellM = d.cellsize_m || grid.cellsize;
    fileBytes = Buffer.from(d.asc, 'utf8');
  } else {
    fileBytes = Buffer.from(d.geotiff_base64, 'base64');
    ext = 'tif';
    try {
      const r = readGeoTiff(fileBytes);
      const crs = rasterCrs(r, d.source_crs);
      crsCode = crs.code;
      const g = rasterToGrid(r, crs);
      grid = g.grid; cellM = d.cellsize_m || g.cellsize_m; warnings.push(...g.warnings);
    } catch (e) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
  }
  const stats = terrainStats(grid, cellM);
  const layoutTerrain = terrainForLayout(grid, d.max_side || 64, cellM);
  let saved: any = null;
  if (d.farm_id) {
    if (!hasPermission(req.user, 'land.import')) throw forbidden('saving a terrain surface needs land.import'); // analysis alone is read-only
    const farm = await getScoped(req, 'farms', d.farm_id, 'farm');
    const dir = path.join(config.storageDir, 'gis', 'terrain', String(farm.id));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`); // server-chosen name: no path injection
    fs.writeFileSync(file, fileBytes);
    await transaction(async (q) => {
      const t = await q.query<any>(`INSERT INTO terrain_surfaces (organization_id, farm_id, name, local_path, resolution_m, crs, min_elevation_m, max_elevation_m, created_by)
                                    VALUES (?,?,?,?,?,?,?,?,?)`, [farm.organization_id, farm.id, d.name || 'DEM', file, cellM, crsCode, stats.min_elevation_m, stats.max_elevation_m, req.user!.id]);
      if (d.parcel_id) {
        const p = await one<any>(q, 'SELECT id FROM land_parcels WHERE id = ? AND farm_id = ?', [d.parcel_id, farm.id]);
        if (!p) throw badRequest('parcel is not part of this farm');
        await q.query('UPDATE land_parcels SET mean_elevation_m = ?, mean_slope_pct = ?, aspect_deg = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
          [stats.mean_elevation_m, stats.mean_slope_pct, stats.mean_aspect_deg, d.parcel_id]);
      }
      await audit(req, 'import', 'terrain_surface', t.insertId, { after: { cells: stats.cells }, orgId: farm.organization_id }, q);
      saved = { terrain_surface_id: t.insertId };
    });
  }
  res.json({ data: { stats, layout_terrain: layoutTerrain, saved, warnings } });
}));

parcels.use('/', crudRouter({
  table: 'land_parcels', entity: 'land_parcel', module: 'land', filters: ['farm_id', 'land_use'], searchColumn: 'parcel_number', orderBy: 't.parcel_number',
  parents: { farm_id: 'farms' },
  schema: { farm_id: { type: 'integer', required: true, min: 1 }, parcel_number: { type: 'string', required: true, maxLength: 64 },
    land_use: { type: 'string', maxLength: 64 }, ownership: { type: 'string' }, area_m2: { type: 'number', min: 0 },
    mean_elevation_m: { type: 'number' }, mean_slope_pct: { type: 'number', min: 0, max: 500 }, aspect_deg: { type: 'number', min: 0, max: 360 },
    suitability_class: { type: 'string', maxLength: 32 }, boundary: { type: 'object' } },
  prepare: withBoundary('boundary_geojson', 'area_m2'),
}));

// ------------------------------------------------------------------ plots
export const plots = Router();

plots.post('/subdivide', requirePermission('fields.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    field_id: { type: 'integer', required: true, min: 1 }, rows: { type: 'integer', required: true, min: 1, max: 100 },
    cols: { type: 'integer', required: true, min: 1, max: 100 }, angle_deg: { type: 'number', min: -180, max: 180 },
    prefix: { type: 'string', maxLength: 20 }, save: { type: 'boolean' }, replace: { type: 'boolean' },
  });
  const field = await getScoped(req, 'fields', d.field_id, 'field');
  if (!field.boundary_geojson) throw badRequest('field has no boundary polygon to subdivide');
  const g = JSON.parse(field.boundary_geojson);
  if (g.type !== 'Polygon') throw badRequest('only single Polygon fields can be subdivided');
  if (g.coordinates.length > 1) throw badRequest('fields with holes cannot be subdivided automatically');
  const result = subdividePolygon(g.coordinates[0], d.rows, d.cols, d.angle_deg || 0);
  const prefix = d.prefix || `${field.code}-`;
  const items = result.plots.map((p) => ({ ...p, code: prefix + p.code, geometry: { type: 'Polygon', coordinates: [p.ring] } }));
  if (d.save) {
    await transaction(async (q) => {
      if (d.replace) {
        const used = await one<any>(q, 'SELECT COUNT(*) AS n FROM crop_allocations WHERE plot_id IN (SELECT id FROM plots WHERE field_id = ?)', [field.id]);
        if (used.n) throw badRequest('existing plots have crop allocations; they cannot be replaced');
        await q.query('DELETE FROM plots WHERE field_id = ?', [field.id]);
      }
      for (const p of items) {
        await q.query(`INSERT INTO plots (organization_id, field_id, code, name, area_m2, status, boundary_geojson, created_by) VALUES (?,?,?,?,?, 'planned', ?, ?)`,
          [field.organization_id, field.id, p.code, `Row ${p.row} / Col ${p.col}`, p.area_m2, JSON.stringify(p.geometry), req.user!.id])
          .catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest(`plot ${p.code} already exists (use replace)`); throw e; });
      }
      await audit(req, 'subdivide', 'field', field.id, { after: { rows: d.rows, cols: d.cols, plots: items.length }, orgId: field.organization_id }, q);
    });
  }
  res.json({ data: { field_area_m2: result.field_area_m2, plots: items.map(({ ring, ...rest }) => rest), saved: !!d.save } });
}));

plots.use('/', crudRouter({
  table: 'plots', entity: 'plot', module: 'fields', filters: ['field_id', 'status'], orderBy: 't.code', parents: { field_id: 'fields' },
  schema: { field_id: { type: 'integer', required: true, min: 1 }, code: { type: 'string', required: true, maxLength: 64 }, name: { type: 'string' },
    area_m2: { type: 'number', min: 0 }, status: { type: 'string', maxLength: 32 }, boundary: { type: 'object' } },
  prepare: (d) => { d = withBoundary('boundary_geojson', 'area_m2')(d); if (d.status === undefined && d.code) d.status = 'planned'; return d; },
}));

// ------------------------------------------------------------------ aquaponics
export const aquaponics = Router();

aquaponics.post('/size', requirePermission('aquaponics.view'), ah(async (req, res) => {
  try { res.json({ data: aquaponicSizing(req.body || {}) }); } catch (e) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
}));

/** Generate a simple aquaponic loop layout: fish tank -> filter -> grow beds -> sump. */
aquaponics.post('/:id/layout', requirePermission('aquaponics.edit'), ah(async (req, res) => {
  const sys = await getScoped(req, 'aquaponic_systems', idParam(req), 'aquaponic system');
  const d = validate<any>(req.body, {
    feeding_rate_pct: { type: 'number', required: true, min: 0.1, max: 5 }, crop_type: { type: 'string', required: true, enum: ['leafy', 'fruiting'] },
    bed_width: { type: 'number', min: 0.3, max: 3 }, bed_length: { type: 'number', min: 0.5, max: 30 }, path_width: { type: 'number', min: 0.4, max: 3 },
    pump_flow_l_h: { type: 'number', min: 0 }, crop_code: { type: 'string' },
  });
  const sizing = aquaponicSizing({ fish_tank_volume_l: Number(sys.fish_tank_volume_l), stocking_kg_m3: Number(sys.stocking_kg_m3), feeding_rate_pct: d.feeding_rate_pct,
    crop_type: d.crop_type, pump_flow_l_h: d.pump_flow_l_h });
  const bw = d.bed_width || 1.2, bl = d.bed_length || 6, pw = d.path_width || 0.8;
  const target = (sizing.grow_bed_area_m2.min + sizing.grow_bed_area_m2.max) / 2;
  const nBeds = Math.max(1, Math.ceil(target / (bw * bl)));
  const tankD = Math.max(1, Math.sqrt(Number(sys.fish_tank_volume_l) / 1000 / 1.2 / Math.PI) * 2); // 1.2 m deep round tank
  // Filtration (FR-015): media beds filter the water themselves; other systems need solids removal and a biofilter.
  const filt = String(sys.filtration || 'swirl_biofilter');
  const units: { id: string; label: string }[] = filt === 'media_bed' ? []
    : filt === 'drum_mbbr' ? [{ id: 'drum-filter', label: 'Drum filter' }, { id: 'mbbr', label: 'MBBR biofilter' }]
    : filt === 'settling_tank' ? [{ id: 'settling', label: 'Settling tank' }, { id: 'biofilter', label: 'Biofilter' }]
    : [{ id: 'swirl', label: 'Swirl filter' }, { id: 'biofilter', label: 'Biofilter' }];
  const objects: LayoutObject[] = [{ id: 'fish-tank', type: 'water_tank', label: 'Fish tank', x: 1, y: 1, w: round(tankD), l: round(tankD), height: 1.2 }];
  units.forEach((u, k) => objects.push({ id: u.id, type: 'water_tank', label: u.label, x: round(1 + tankD + 1 + k * 1.5), y: 1, w: 1, l: 1, height: 1 }));
  objects.push({ id: 'sump', type: 'water_tank', label: 'Sump', x: round(1 + tankD + 1 + units.length * 1.5), y: 1, w: 1, l: 1, height: 0.8 });
  const y0 = 1 + tankD + 1.5;
  for (let i = 0; i < nBeds; i++) {
    objects.push({ id: `bed-${i + 1}`, type: 'bed', label: `Bed ${i + 1}`, x: round(1 + i * (bw + pw)), y: round(y0), w: bw, l: bl, height: 0.8, crop_code: d.crop_code,
      row_spacing: d.crop_type === 'leafy' ? 0.25 : 0.5, plant_spacing: d.crop_type === 'leafy' ? 0.2 : 0.45 });
  }
  const W = Math.max(1 + nBeds * (bw + pw) + 1, 1 + tankD + 3 + units.length * 1.5), L = y0 + bl + 1;
  const filtNote = filt === 'media_bed' ? 'Media beds act as mechanical and biological filter; keep fish density low (about ≤ 20 kg/m³) and beds at least 30 cm deep.'
    : `Separate solids removal and biofilter (${units.map((u) => u.label.toLowerCase()).join(' + ')}).`;
  objects.push({ id: 'pipe-main', type: 'pipe', label: undefined, x: 1, y: round(y0 - 0.6), w: round(W - 2), l: 0.1, height: 0.05 });
  const doc: LayoutDocument = { schema: 'clis.layout/1', units: 'm', field: { width: round(W), length: round(L) }, grid: 0.1, objects };
  await db.query('UPDATE aquaponic_systems SET grow_bed_area_m2 = ?, layout_geojson = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [round(nBeds * bw * bl), JSON.stringify(doc), sys.id]);
  await audit(req, 'generate_layout', 'aquaponic_system', sys.id, { after: { beds: nBeds }, orgId: sys.organization_id });
  const warnings = [...(sizing.warnings || [])];
  if (filt === 'media_bed' && Number(sys.stocking_kg_m3) > 20) warnings.push(`stocking ${Number(sys.stocking_kg_m3)} kg/m³ is high for media-bed-only filtration; add solids removal or reduce stocking`);
  res.json({ data: { document: doc, capacity: { ...sizing, beds: nBeds, grow_bed_area_built_m2: round(nBeds * bw * bl), filtration: filtNote, warnings: undefined }, warnings } });
}));

aquaponics.use('/', crudRouter({
  table: 'aquaponic_systems', entity: 'aquaponic_system', module: 'aquaponics', filters: ['farm_id'], parents: { farm_id: 'farms' },
  schema: { farm_id: { type: 'integer', required: true, min: 1 }, name: { type: 'string', required: true }, fish_species: { type: 'string' },
    fish_tank_volume_l: { type: 'number', required: true, min: 50 }, stocking_kg_m3: { type: 'number', required: true, min: 0.1, max: 200 },
    grow_bed_area_m2: { type: 'number', min: 0 }, filtration: { type: 'string', enum: ['swirl_biofilter', 'drum_mbbr', 'settling_tank', 'media_bed'] } },
}));

// ------------------------------------------------------------------ orchards
export const orchards = Router();

orchards.post('/layout', requirePermission('orchards.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    width: { type: 'number', required: true, min: 2, max: 5000 }, length: { type: 'number', required: true, min: 2, max: 5000 },
    row_spacing: { type: 'number', required: true, min: 0.5, max: 30 }, tree_spacing: { type: 'number', required: true, min: 0.3, max: 30 },
    system: { type: 'string', required: true, enum: ['square', 'rectangular', 'triangular', 'quincunx'] }, headland: { type: 'number', min: 0 }, border: { type: 'number', min: 0 },
    pollinizer_every: { type: 'integer', min: 2, max: 50 }, crop_code: { type: 'string' }, tree_height: { type: 'number', min: 0.5, max: 40 },
    row_bearing_deg: { type: 'number', min: 0, max: 180 }, main_variety_id: { type: 'integer', min: 1 }, pollinizer_variety_id: { type: 'integer', min: 1 },
    save_as: { type: 'string' }, farm_id: { type: 'integer', min: 1 }, field_id: { type: 'integer', min: 1 },
  });
  let out: ReturnType<typeof orchardLayout>;
  try { out = orchardLayout(d); } catch (e) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
  if (out.trees > 20000) throw badRequest(`${out.trees} trees: too many for one layout; split the block`);
  // pollination compatibility of the chosen main and pollinizer varieties (informational, never blocks)
  let pollination: any = null;
  if (d.main_variety_id && d.pollinizer_variety_id) {
    const vs = await db.query<any[]>(`SELECT v.id, v.name, v.pollination_group, v.rootstock, c.code AS crop_code FROM crop_varieties v JOIN crops c ON c.id = v.crop_id
                                       WHERE v.id IN (?, ?)`, [d.main_variety_id, d.pollinizer_variety_id]);
    const main = vs.find((v) => v.id === d.main_variety_id), pz = vs.find((v) => v.id === d.pollinizer_variety_id);
    if (!main || !pz) throw badRequest('variety not found');
    if (d.crop_code && main.crop_code !== d.crop_code) throw badRequest('the main variety belongs to another crop');
    pollination = { main: { name: main.name, group: main.pollination_group, rootstock: main.rootstock }, pollinizer: { name: pz.name, group: pz.pollination_group, rootstock: pz.rootstock },
      ...pollinationCheck(main, pz) };
    if (!d.pollinizer_every) pollination.notes.push('no pollinizer spacing set: enter "Pollinizer 1 in" (commonly 1 in 8 to 1 in 10 trees)');
  }
  let layoutId: number | null = null;
  if (d.save_as) {
    if (!d.farm_id) throw badRequest('farm_id is required to save');
    const farm = await getScoped(req, 'farms', d.farm_id, 'farm');
    if (d.field_id && !(await one(db, 'SELECT id FROM fields WHERE id = ? AND farm_id = ?', [d.field_id, farm.id]))) throw badRequest('field is not part of this farm');
    const json = JSON.stringify(out.document);
    layoutId = await transaction(async (q) => {
      const l = await q.query<any>(`INSERT INTO layouts (organization_id, farm_id, field_id, name, layout_type, status, created_by) VALUES (?,?,?,?, 'orchard', 'draft', ?)`,
        [farm.organization_id, farm.id, d.field_id || null, d.save_as, req.user!.id]);
      const v = await q.query<any>(`INSERT INTO layout_versions (layout_id, version_no, document, checksum_sha256, comment, created_by) VALUES (?, 1, ?, ?, 'generated orchard', ?)`,
        [l.insertId, json, crypto.createHash('sha256').update(json).digest('hex'), req.user!.id]);
      await q.query('UPDATE layouts SET current_version_id = ? WHERE id = ?', [v.insertId, l.insertId]);
      await audit(req, 'create', 'layout', l.insertId, { after: { orchard: true, trees: out!.trees }, orgId: farm.organization_id }, q);
      return l.insertId as number;
    });
  }
  const { positions, document, ...summary } = out;
  res.json({ data: { ...summary, pollination, layout_id: layoutId, document: layoutId ? null : document } });
}));

orchards.get('/tree-records', requirePermission('orchards.view'), ah(async (req, res) => {
  const org = orgScope(req);
  const alloc = queryId(req, 'allocation_id'); // all trees of one allocation, else recent changes
  res.json({ data: await db.query(
    `SELECT pp.*, pr.row_no, a.id AS allocation_id, c.common_name AS crop FROM plant_positions pp JOIN planting_rows pr ON pr.id = pp.planting_row_id
       JOIN planting_layouts pl ON pl.id = pr.planting_layout_id JOIN crop_allocations a ON a.id = pl.allocation_id JOIN crops c ON c.id = a.crop_id
      WHERE (? IS NULL OR a.organization_id = ?) AND (? IS NULL OR a.id = ?) AND (? IS NOT NULL OR pp.status IN ('missing','replaced','removed'))
      ORDER BY pr.row_no, pp.position_no LIMIT 20000`, [org, org, alloc, alloc, alloc]) });
}));

/** Register a saved orchard layout's trees against a crop allocation, so each tree gets a record. */
orchards.post('/register-trees', requirePermission('orchards.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, { allocation_id: { type: 'integer', required: true, min: 1 }, layout_id: { type: 'integer', required: true, min: 1 },
    planted_on: { type: 'date' }, tree_age_years: { type: 'number', min: 0, max: 500 } });
  const alloc = await getScoped(req, 'crop_allocations', d.allocation_id, 'allocation');
  const layout = await getScoped(req, 'layouts', d.layout_id, 'layout');
  if (layout.farm_id !== alloc.farm_id) throw badRequest('layout and allocation belong to different farms');
  const v = await one<any>(db, 'SELECT document FROM layout_versions WHERE layout_id = ? ORDER BY version_no DESC LIMIT 1', [layout.id]);
  const doc: LayoutDocument = JSON.parse(v.document);
  // Generated trees carry "tree-r<row>-p<2 x position>" ids (any row bearing); older layouts or hand-placed trees are grouped by x.
  const trees = doc.objects.filter((o) => o.type === 'tree').map((o) => {
    const m = /^tree-r(\d+)-p(-?\d+)/.exec(o.id);
    return { x: round(o.x + o.w / 2), y: round(o.y + o.l / 2), row: m ? Number(m[1]) : null, pos: m ? Number(m[2]) : null };
  });
  if (!trees.length) throw badRequest('layout has no trees');
  const byId = trees.every((t) => t.row != null);
  const rowsByX = new Map<number, { x: number; y: number; pos: number | null }[]>();
  for (const t of trees) { const k = byId ? t.row! : Math.round(t.x * 10) / 10; rowsByX.set(k, [...(rowsByX.get(k) || []), t]); }
  const result = await transaction(async (q) => {
    if (await one(q, 'SELECT id FROM planting_layouts WHERE allocation_id = ?', [alloc.id])) throw badRequest('trees are already registered for this allocation');
    const pl = await q.query<any>(`INSERT INTO planting_layouts (allocation_id, arrangement, plant_count, created_by) VALUES (?, 'rectangular', ?, ?)`, [alloc.id, trees.length, req.user!.id]);
    let rowNo = 0;
    for (const x of Array.from(rowsByX.keys()).sort((a, b) => a - b)) {
      const ts = rowsByX.get(x)!.sort((a, b) => (byId ? a.pos! - b.pos! : a.y - b.y));
      rowNo++;
      const r = await q.query<any>(`INSERT INTO planting_rows (planting_layout_id, row_no, x1_m, y1_m, x2_m, y2_m, plant_count, created_by) VALUES (?,?,?,?,?,?,?,?)`,
        [pl.insertId, rowNo, ts[0].x, ts[0].y, ts[ts.length - 1].x, ts[ts.length - 1].y, ts.length, req.user!.id]);
      let k = 0;
      for (const t of ts) {
        await q.query(`INSERT INTO plant_positions (planting_row_id, position_no, x_m, y_m, status, planted_on, tree_age_years, created_by) VALUES (?,?,?,?, 'planted', ?, ?, ?)`,
          [r.insertId, ++k, t.x, t.y, d.planted_on || null, d.tree_age_years != null ? d.tree_age_years : null, req.user!.id]);
      }
    }
    await audit(req, 'register_trees', 'crop_allocation', alloc.id, { after: { trees: trees.length, rows: rowNo }, orgId: alloc.organization_id }, q);
    return { planting_layout_id: pl.insertId, rows: rowNo, trees: trees.length };
  });
  res.status(201).json({ data: result });
}));

/** Tree status change: missing, replaced (new planting date / age), removed. */
orchards.put('/trees/:id', requirePermission('orchards.edit'), ah(async (req, res) => {
  const id = idParam(req);
  const org = orgScope(req);
  const t = await one<any>(db, `SELECT pp.*, a.organization_id FROM plant_positions pp JOIN planting_rows pr ON pr.id = pp.planting_row_id
                                 JOIN planting_layouts pl ON pl.id = pr.planting_layout_id JOIN crop_allocations a ON a.id = pl.allocation_id
                                WHERE pp.id = ? AND (? IS NULL OR a.organization_id = ?)`, [id, org, org]);
  if (!t) throw notFound('tree');
  const d = validate<any>(req.body, { status: { type: 'string', required: true, enum: ['planned', 'planted', 'missing', 'replaced', 'removed'] },
    planted_on: { type: 'date' }, tree_age_years: { type: 'number', min: 0, max: 500 } });
  await db.query('UPDATE plant_positions SET status = ?, planted_on = COALESCE(?, planted_on), tree_age_years = COALESCE(?, tree_age_years), updated_at = UTC_TIMESTAMP() WHERE id = ?',
    [d.status, d.planted_on || null, d.tree_age_years != null ? d.tree_age_years : null, id]);
  await audit(req, `tree_${d.status}`, 'plant_position', id, { before: { status: t.status }, after: d, orgId: t.organization_id });
  res.json({ data: { id, ...d } });
}));

const round = (v: number) => Math.round(v * 100) / 100;
