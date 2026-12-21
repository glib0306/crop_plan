/**
 * Controlled-environment agriculture (FR-013, FR-014, FR-016) and soil (FR-018).
 * Each /:id/layout endpoint generates a layout from design parameters, stores the
 * structural records and returns a clis.layout/1 document for the 2D/3D designers.
 */
import { Router } from 'express';
import { LayoutDocument, LayoutObject } from '../../../shared/layout';
import { db, one, transaction } from '../db';
import { ah, badRequest, forbidden, idParam, notFound, validate, queryId } from '../http';
import { audit } from '../middleware/audit';
import { hasPermission, orgScope, requirePermission, scopeSql } from '../middleware/auth';
import { childRouter, crudRouter, getScoped } from './crud';
import { lightingSummary } from '../lib/lighting';

const r2 = (v: number) => Math.round(v * 100) / 100;

const LIGHT_SCHEMA = { model: { type: 'string' as const }, power_w: { type: 'number' as const, required: true, min: 1, max: 5000 },
  ppfd_umol_m2_s: { type: 'number' as const, min: 0, max: 3000 }, photoperiod_h: { type: 'number' as const, required: true, min: 0, max: 24 } };

async function insertLights(req: any, orgId: number, targets: Record<string, number>[], d: any, entity: string, entityId: number) {
  return transaction(async (q) => {
    const ids: number[] = [];
    for (const t of targets) {
      const r = await q.query<any>(`INSERT INTO grow_lights (organization_id, vertical_shelf_id, greenhouse_zone_id, model, power_w, ppfd_umol_m2_s, photoperiod_h, created_by)
                                    VALUES (?,?,?,?,?,?,?,?)`, [orgId, t.vertical_shelf_id || null, t.greenhouse_zone_id || null, d.model || null, d.power_w,
        d.ppfd_umol_m2_s != null ? d.ppfd_umol_m2_s : null, d.photoperiod_h, req.user.id]);
      ids.push(r.insertId);
    }
    await audit(req, 'add_lights', entity, entityId, { after: { ...d, fixtures: ids.length }, orgId }, q);
    return ids;
  });
}

/** Group fixtures by the lit area they share (a greenhouse zone or one shelf). */
function groupLights(rows: any[], label: (l: any) => string, area: (l: any) => number | null, key: (l: any) => string = label) {
  const g = new Map<string, { label: string; area_m2: number | null; fixtures: { power_w: number; ppfd: number | null; photoperiod_h: number }[] }>();
  for (const l of rows) {
    const k = key(l);
    if (!g.has(k)) g.set(k, { label: label(l), area_m2: area(l), fixtures: [] });
    g.get(k)!.fixtures.push({ power_w: Number(l.power_w || 0), ppfd: l.ppfd_umol_m2_s != null ? Number(l.ppfd_umol_m2_s) : null, photoperiod_h: Number(l.photoperiod_h || 0) });
  }
  return Array.from(g.values());
}

/** Delete one light; the owning greenhouse or vertical facility decides the permission. */
export async function deleteLight(req: any, id: number) {
  const org = orgScope(req);
  const l = await one<any>(db, 'SELECT * FROM grow_lights WHERE id = ? AND (? IS NULL OR organization_id = ?)', [id, org, org]);
  if (!l) throw notFound('light');
  const mod = l.vertical_shelf_id ? 'vertical' : 'greenhouses';
  if (!hasPermission(req.user, `${mod}.edit`)) throw forbidden(`needs ${mod}.edit`);
  await db.query('DELETE FROM grow_lights WHERE id = ?', [id]);
  await audit(req, 'delete', 'grow_light', id, { before: l, orgId: l.organization_id });
}

// ------------------------------------------------------------------ greenhouses
export const greenhouses = Router();

greenhouses.post('/:id/layout', requirePermission('greenhouses.edit'), ah(async (req, res) => {
  const gh = await getScoped(req, 'greenhouses', idParam(req), 'greenhouse');
  const d = validate<any>(req.body, {
    bed_width: { type: 'number', required: true, min: 0.2, max: 5 }, path_width: { type: 'number', required: true, min: 0.3, max: 5 },
    end_walkway: { type: 'number', min: 0, max: 10 }, side_clearance: { type: 'number', min: 0, max: 5 },
    crop_code: { type: 'string', maxLength: 64 }, row_spacing: { type: 'number', min: 0.05 }, plant_spacing: { type: 'number', min: 0.05 },
    orientation: { type: 'string', enum: ['lengthwise', 'crosswise'] },
  });
  const W = Number(gh.width_m), L = Number(gh.length_m);
  const endW = d.end_walkway != null ? d.end_walkway : 1.2, side = d.side_clearance != null ? d.side_clearance : 0.3;
  const across = d.orientation === 'crosswise';
  const span = (across ? L - 2 * endW : W - 2 * side); // dimension beds are stacked across
  const bedLen = (across ? W - 2 * side : L - 2 * endW);
  if (span <= 0 || bedLen <= 0) throw badRequest('greenhouse is too small for the walkway and clearance settings');
  const nBeds = Math.floor((span + d.path_width) / (d.bed_width + d.path_width));
  if (nBeds < 1) throw badRequest('no bed fits with these dimensions');
  const used = nBeds * d.bed_width + (nBeds - 1) * d.path_width;
  const start = (span - used) / 2;
  const objects: LayoutObject[] = [];
  for (let i = 0; i < nBeds; i++) {
    const off = start + i * (d.bed_width + d.path_width);
    objects.push({
      id: `bed-${i + 1}`, type: 'bed', label: `Bed ${i + 1}`, crop_code: d.crop_code, row_spacing: d.row_spacing, plant_spacing: d.plant_spacing,
      x: across ? side : side + off, y: across ? endW + off : endW, w: across ? bedLen : d.bed_width, l: across ? d.bed_width : bedLen,
      rotation: 0, height: 0.3,
    });
  }
  // For crosswise beds rows still run along the bed's long side: rotate the bed frame 90°.
  if (across) objects.forEach((o) => { const cx = o.x + o.w / 2, cy = o.y + o.l / 2; const w = o.w; o.w = o.l; o.l = w; o.x = cx - o.w / 2; o.y = cy - o.l / 2; o.rotation = 90; });
  const doc: LayoutDocument = { schema: 'clis.layout/1', units: 'm', field: { width: W, length: L }, grid: 0.1, objects };
  const bedArea = nBeds * d.bed_width * bedLen;
  let plants: number | null = null;
  if (d.row_spacing && d.plant_spacing) {
    const rowsPerBed = Math.max(1, Math.floor(d.bed_width / d.row_spacing));
    plants = nBeds * rowsPerBed * Math.floor(bedLen / d.plant_spacing);
  }
  await transaction(async (q) => {
    await q.query('DELETE FROM growing_beds WHERE greenhouse_id = ?', [gh.id]);
    const crop = d.crop_code ? await one<any>(q, 'SELECT id FROM crops WHERE code = ? LIMIT 1', [d.crop_code]) : null;
    for (const o of objects) {
      await q.query(`INSERT INTO growing_beds (organization_id, greenhouse_id, name, x_m, y_m, width_m, length_m, crop_id, rows, plant_spacing_m, created_by)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [gh.organization_id, gh.id, o.label, o.x, o.y, d.bed_width, bedLen, crop ? crop.id : null,
        d.row_spacing ? Math.max(1, Math.floor(d.bed_width / d.row_spacing)) : null, d.plant_spacing || null, req.user!.id]);
    }
    await audit(req, 'generate_layout', 'greenhouse', gh.id, { after: { ...d, beds: nBeds }, orgId: gh.organization_id }, q);
  });
  res.json({ data: { document: doc, capacity: {
    floor_area_m2: r2(W * L), beds: nBeds, bed_length_m: r2(bedLen), growing_area_m2: r2(bedArea),
    space_utilization_pct: r2((bedArea / (W * L)) * 100), plant_capacity: plants,
  } } });
}));

/** FR-013/016 environmental zones (ventilation, lighting, temperature, humidity, air circulation, microclimate) with targets. */
greenhouses.use('/environmental-zones', crudRouter({
  table: 'environmental_zones', entity: 'environmental_zone', module: 'greenhouses', filters: ['farm_id', 'zone_type'], orderBy: 't.zone_type, t.name',
  parents: { farm_id: 'farms' },
  schema: { farm_id: { type: 'integer', required: true, min: 1 }, name: { type: 'string', required: true },
    zone_type: { type: 'string', required: true, enum: ['ventilation', 'lighting', 'temperature', 'humidity', 'air_circulation', 'microclimate'] },
    target_min: { type: 'number' }, target_max: { type: 'number' }, unit: { type: 'string', maxLength: 16 }, geojson: { type: 'string', maxLength: 5000000 } },
  prepare: (d, _req, before) => {
    const lo = d.target_min !== undefined ? d.target_min : before && before.target_min, hi = d.target_max !== undefined ? d.target_max : before && before.target_max;
    if (lo != null && hi != null && Number(lo) > Number(hi)) throw badRequest('target_min must not exceed target_max');
    return d;
  },
}));

/** Zones inside one greenhouse (growing, walkway, ventilation, lighting, irrigation, propagation). */
greenhouses.use('/zones', childRouter({
  table: 'greenhouse_zones', entity: 'greenhouse_zone', module: 'greenhouses', orderBy: 'zone_type, name',
  parent: { table: 'greenhouses', column: 'greenhouse_id', entity: 'greenhouse' },
  schema: { name: { type: 'string', required: true }, zone_type: { type: 'string', required: true, enum: ['growing', 'walkway', 'ventilation', 'lighting', 'irrigation', 'propagation'] },
    x_m: { type: 'number', min: 0 }, y_m: { type: 'number', min: 0 }, width_m: { type: 'number', min: 0 }, length_m: { type: 'number', min: 0 } },
  prepare: (d, gh) => {
    if (d.x_m != null && d.width_m != null && d.x_m + d.width_m > Number(gh.width_m) + 1e-6) throw badRequest('zone extends beyond the greenhouse width');
    if (d.y_m != null && d.length_m != null && d.y_m + d.length_m > Number(gh.length_m) + 1e-6) throw badRequest('zone extends beyond the greenhouse length');
    return d;
  },
}));

greenhouses.delete('/lights/:id', ah(async (req, res) => { await deleteLight(req, idParam(req)); res.status(204).end(); }));

/** Saved beds and zones of a greenhouse, with the layout rebuilt from the stored beds. */
greenhouses.get('/:id/structure', requirePermission('greenhouses.view'), ah(async (req, res) => {
  const gh = await getScoped(req, 'greenhouses', idParam(req), 'greenhouse');
  const beds = await db.query<any[]>(`SELECT b.*, c.code AS crop_code, c.common_name AS crop_name FROM growing_beds b LEFT JOIN crops c ON c.id = b.crop_id
                                       WHERE b.greenhouse_id = ? ORDER BY b.id`, [gh.id]);
  const zones = await db.query<any[]>('SELECT * FROM greenhouse_zones WHERE greenhouse_id = ? ORDER BY zone_type, name', [gh.id]);
  const W = Number(gh.width_m), L = Number(gh.length_m);
  // Beds are stored unrotated (x, y, width = bed width, length = bed length). Crosswise beds were generated
  // stacked along y, so when every bed shares one x the bed frame is turned 90° for display.
  const crosswise = beds.length > 1 && beds.every((b) => Math.abs(Number(b.x_m) - Number(beds[0].x_m)) < 1e-3) && Number(beds[0].length_m) <= W;
  const objects: LayoutObject[] = beds.map((b, k) => ({
    id: `bed-${k + 1}`, type: 'bed', label: b.name, crop_code: b.crop_code || undefined, x: Number(b.x_m), y: Number(b.y_m),
    w: Number(b.width_m), l: Number(b.length_m), rotation: crosswise ? 90 : 0, height: 0.3,
    plant_spacing: b.plant_spacing_m != null ? Number(b.plant_spacing_m) : undefined,
    row_spacing: b.rows ? Number(b.width_m) / Number(b.rows) : undefined,
  }));
  for (const z of zones) {
    if (z.x_m == null || z.width_m == null || z.y_m == null || z.length_m == null) continue;
    objects.push({ id: `zone-${z.id}`, type: z.zone_type === 'walkway' ? 'path' : 'building', label: `${z.name} (${z.zone_type})`, x: Number(z.x_m), y: Number(z.y_m),
      w: Number(z.width_m), l: Number(z.length_m), height: 0.05, layer: 'zones' });
  }
  const area = beds.reduce((s, b) => s + Number(b.width_m) * Number(b.length_m), 0);
  res.json({ data: { beds, zones, document: beds.length || zones.length ? { schema: 'clis.layout/1', units: 'm', field: { width: W, length: L }, grid: 0.1, objects } : null,
    capacity: beds.length ? { floor_area_m2: r2(W * L), beds: beds.length, growing_area_m2: r2(area), space_utilization_pct: r2((area / (W * L)) * 100) } : null } });
}));

greenhouses.get('/:id/lights', requirePermission('greenhouses.view'), ah(async (req, res) => {
  const gh = await getScoped(req, 'greenhouses', idParam(req), 'greenhouse');
  const rows = await db.query<any[]>(`SELECT l.*, z.name AS zone_name, z.width_m, z.length_m FROM grow_lights l JOIN greenhouse_zones z ON z.id = l.greenhouse_zone_id
                                       WHERE z.greenhouse_id = ? ORDER BY z.name, l.id`, [gh.id]);
  const groups = groupLights(rows, (l) => `zone ${l.zone_name}`, (l) => (l.width_m != null && l.length_m != null ? Number(l.width_m) * Number(l.length_m) : null));
  res.json({ data: { lights: rows, ...lightingSummary(groups) } });
}));

greenhouses.post('/:id/lights', requirePermission('greenhouses.edit'), ah(async (req, res) => {
  const gh = await getScoped(req, 'greenhouses', idParam(req), 'greenhouse');
  const d = validate<any>(req.body, { greenhouse_zone_id: { type: 'integer', required: true, min: 1 }, ...LIGHT_SCHEMA, count: { type: 'integer', min: 1, max: 500 } });
  if (!(await one(db, 'SELECT id FROM greenhouse_zones WHERE id = ? AND greenhouse_id = ?', [d.greenhouse_zone_id, gh.id]))) throw badRequest('zone is not part of this greenhouse');
  const ids = await insertLights(req, gh.organization_id, Array.from({ length: d.count || 1 }, () => ({ greenhouse_zone_id: d.greenhouse_zone_id })), d, 'greenhouse', gh.id);
  res.status(201).json({ data: { created: ids.length } });
}));

greenhouses.use('/', crudRouter({
  table: 'greenhouses', entity: 'greenhouse', module: 'greenhouses', filters: ['farm_id', 'structure_type'], parents: { farm_id: 'farms' },
  schema: {
    farm_id: { type: 'integer', required: true, min: 1 }, name: { type: 'string', required: true },
    structure_type: { type: 'string', enum: ['greenhouse', 'polyhouse', 'shade_net', 'tunnel'] },
    length_m: { type: 'number', required: true, min: 1, max: 2000 }, width_m: { type: 'number', required: true, min: 1, max: 500 },
    gutter_height_m: { type: 'number', min: 0, max: 20 }, ridge_height_m: { type: 'number', min: 0, max: 30 },
    covering: { type: 'string', maxLength: 64 }, orientation_deg: { type: 'number', min: 0, max: 360 },
    x_m: { type: 'number' }, y_m: { type: 'number' },
  },
}));

// ------------------------------------------------------------------ hydroponics
export const hydroponics = Router();

hydroponics.post('/:id/layout', requirePermission('hydroponics.edit'), ah(async (req, res) => {
  const sys = await getScoped(req, 'hydroponic_systems', idParam(req), 'hydroponic system');
  const d = validate<any>(req.body, {
    area_length: { type: 'number', required: true, min: 1 }, area_width: { type: 'number', required: true, min: 0.5 },
    channel_length: { type: 'number', min: 0.5 }, channel_spacing: { type: 'number', required: true, min: 0.05 },
    hole_spacing: { type: 'number', required: true, min: 0.05 }, channel_width: { type: 'number', min: 0.05 },
    slope_pct: { type: 'number', min: 0, max: 10 }, crop_code: { type: 'string' }, end_clearance: { type: 'number', min: 0 },
  });
  const cw = d.channel_width || 0.1, endC = d.end_clearance != null ? d.end_clearance : 0.5;
  const chLen = Math.min(d.channel_length || d.area_length - 2 * endC, d.area_length - 2 * endC);
  if (chLen <= 0) throw badRequest('area is too short for the end clearance');
  const n = Math.floor((d.area_width - cw) / d.channel_spacing) + 1;
  const sites = Math.floor(chLen / d.hole_spacing);
  const warnings: string[] = [];
  if (sys.system_type === 'nft' && chLen > 15) warnings.push('NFT channels longer than about 12-15 m risk oxygen and nutrient depletion at the far end.');
  if (sys.system_type === 'nft' && (d.slope_pct == null || d.slope_pct < 1 || d.slope_pct > 4)) warnings.push('NFT channels are usually sloped 1-4% (about 1:100 to 1:25).');
  const objects: LayoutObject[] = [];
  const x0 = (d.area_width - ((n - 1) * d.channel_spacing + cw)) / 2;
  for (let i = 0; i < n; i++) {
    objects.push({ id: `ch-${i + 1}`, type: 'hydro_channel', label: `C${i + 1}`, x: x0 + i * d.channel_spacing, y: endC, w: cw, l: chLen, height: 0.9,
      crop_code: d.crop_code, row_spacing: cw, plant_spacing: d.hole_spacing });
  }
  await transaction(async (q) => {
    await q.query('DELETE FROM hydroponic_channels WHERE hydroponic_system_id = ?', [sys.id]);
    const crop = d.crop_code ? await one<any>(q, 'SELECT id FROM crops WHERE code = ? LIMIT 1', [d.crop_code]) : null;
    for (let i = 0; i < n; i++) {
      await q.query(`INSERT INTO hydroponic_channels (hydroponic_system_id, channel_no, length_m, hole_spacing_m, slope_pct, crop_id, plant_sites, created_by)
                     VALUES (?,?,?,?,?,?,?,?)`, [sys.id, i + 1, chLen, d.hole_spacing, d.slope_pct, crop ? crop.id : null, sites, req.user!.id]);
    }
    await audit(req, 'generate_layout', 'hydroponic_system', sys.id, { after: { ...d, channels: n }, orgId: sys.organization_id }, q);
  });
  const total = n * sites;
  res.json({ data: { document: { schema: 'clis.layout/1', units: 'm', field: { width: d.area_width, length: d.area_length }, grid: 0.05, objects },
    capacity: { channels: n, channel_length_m: r2(chLen), sites_per_channel: sites, plant_sites: total,
      plants_per_m2: r2(total / (d.area_length * d.area_width)), total_channel_length_m: r2(n * chLen) }, warnings } });
}));

hydroponics.get('/:id/structure', requirePermission('hydroponics.view'), ah(async (req, res) => {
  const sys = await getScoped(req, 'hydroponic_systems', idParam(req), 'hydroponic system');
  const channels = await db.query<any[]>(`SELECT ch.*, c.code AS crop_code, c.common_name AS crop_name FROM hydroponic_channels ch LEFT JOIN crops c ON c.id = ch.crop_id
                                          WHERE ch.hydroponic_system_id = ? ORDER BY ch.channel_no`, [sys.id]);
  const sites = channels.reduce((s, c) => s + Number(c.plant_sites || 0), 0);
  const lengthM = channels.reduce((s, c) => s + Number(c.length_m), 0);
  // Recirculating flow guide: NFT channels are normally fed 1-2 L/min each.
  const flowNote = sys.system_type === 'nft' && channels.length && sys.flow_rate_l_min != null
    ? (Number(sys.flow_rate_l_min) / channels.length < 1 ? `pump flow gives ${r2(Number(sys.flow_rate_l_min) / channels.length)} L/min per channel; NFT channels usually need 1-2 L/min` : null) : null;
  res.json({ data: { channels, capacity: channels.length ? { channels: channels.length, plant_sites: sites, total_channel_length_m: r2(lengthM),
    flow_per_channel_l_min: sys.flow_rate_l_min != null ? r2(Number(sys.flow_rate_l_min) / channels.length) : null } : null, warnings: flowNote ? [flowNote] : [] } });
}));

hydroponics.use('/', crudRouter({
  table: 'hydroponic_systems', entity: 'hydroponic_system', module: 'hydroponics', filters: ['farm_id', 'system_type'],
  parents: { farm_id: 'farms', greenhouse_id: 'greenhouses' },
  schema: {
    farm_id: { type: 'integer', required: true, min: 1 }, greenhouse_id: { type: 'integer', min: 1 }, name: { type: 'string', required: true },
    system_type: { type: 'string', required: true, enum: ['nft', 'dwc', 'drip', 'ebb_flow', 'vertical', 'aeroponic'] },
    reservoir_volume_l: { type: 'number', min: 0 }, flow_rate_l_min: { type: 'number', min: 0 },
    target_ph_min: { type: 'number', min: 0, max: 14 }, target_ph_max: { type: 'number', min: 0, max: 14 },
    target_ec_min: { type: 'number', min: 0, max: 20 }, target_ec_max: { type: 'number', min: 0, max: 20 },
  },
}));

// ------------------------------------------------------------------ vertical farms
export const verticalFarms = Router();

verticalFarms.post('/:id/layout', requirePermission('vertical.edit'), ah(async (req, res) => {
  const f = await getScoped(req, 'vertical_facilities', idParam(req), 'vertical facility');
  const d = validate<any>(req.body, {
    rack_length: { type: 'number', required: true, min: 0.5 }, rack_depth: { type: 'number', required: true, min: 0.3 },
    aisle_width: { type: 'number', required: true, min: 0.6 }, shelf_pitch: { type: 'number', required: true, min: 0.2 },
    bottom_clearance: { type: 'number', min: 0 }, top_clearance: { type: 'number', min: 0 }, perimeter_clearance: { type: 'number', min: 0 },
    plants_per_m2: { type: 'number', min: 0.1, max: 2000 }, crop_code: { type: 'string' },
  });
  const W = Number(f.width_m), L = Number(f.length_m), H = Number(f.height_m);
  const per = d.perimeter_clearance != null ? d.perimeter_clearance : 1, bot = d.bottom_clearance != null ? d.bottom_clearance : 0.3;
  const top = d.top_clearance != null ? d.top_clearance : 0.6;
  // Racks back-to-back in pairs, one aisle per pair.
  const pairDepth = 2 * d.rack_depth;
  const pairs = Math.floor((W - 2 * per + d.aisle_width) / (pairDepth + d.aisle_width));
  const perLine = Math.floor((L - 2 * per) / d.rack_length);
  const shelves = Math.max(0, Math.floor((H - bot - top) / d.shelf_pitch) + 1);
  if (pairs < 1 || perLine < 1 || shelves < 1) throw badRequest('no rack fits with these dimensions');
  if (d.aisle_width < 0.9) throw badRequest('aisle width below 0.9 m is not workable for people or carts');
  const objects: LayoutObject[] = [];
  let k = 0;
  for (let p = 0; p < pairs; p++) {
    for (const side of [0, 1]) {
      for (let i = 0; i < perLine; i++) {
        k++;
        objects.push({ id: `rack-${k}`, type: 'rack', label: `R${k}`, x: per + p * (pairDepth + d.aisle_width) + side * d.rack_depth, y: per + i * d.rack_length,
          w: d.rack_depth, l: d.rack_length, height: bot + (shelves - 1) * d.shelf_pitch + 0.1, crop_code: d.crop_code });
      }
    }
  }
  const shelfArea = d.rack_length * d.rack_depth;
  const growArea = objects.length * shelves * shelfArea;
  await transaction(async (q) => {
    await q.query('DELETE FROM vertical_racks WHERE vertical_facility_id = ?', [f.id]);
    const crop = d.crop_code ? await one<any>(q, 'SELECT id FROM crops WHERE code = ? LIMIT 1', [d.crop_code]) : null;
    for (const o of objects) {
      const rk = await q.query<any>(`INSERT INTO vertical_racks (vertical_facility_id, rack_code, x_m, y_m, length_m, depth_m, height_m, shelf_count, created_by)
                                     VALUES (?,?,?,?,?,?,?,?,?)`, [f.id, o.label, o.x, o.y, d.rack_length, d.rack_depth, o.height, shelves, req.user!.id]);
      for (let s = 0; s < shelves; s++) {
        await q.query(`INSERT INTO vertical_shelves (vertical_rack_id, level_no, height_from_floor_m, growing_area_m2, crop_id, plants_per_m2, created_by)
                       VALUES (?,?,?,?,?,?,?)`, [rk.insertId, s + 1, r2(bot + s * d.shelf_pitch), r2(shelfArea), crop ? crop.id : null, d.plants_per_m2 || null, req.user!.id]);
      }
    }
    await audit(req, 'generate_layout', 'vertical_facility', f.id, { after: { ...d, racks: objects.length, shelves }, orgId: f.organization_id }, q);
  });
  res.json({ data: { document: { schema: 'clis.layout/1', units: 'm', field: { width: W, length: L }, grid: 0.1, objects },
    capacity: { racks: objects.length, shelves_per_rack: shelves, growing_area_m2: r2(growArea), floor_area_m2: r2(W * L),
      area_multiplier: r2(growArea / (W * L)), plant_capacity: d.plants_per_m2 ? Math.floor(growArea * d.plants_per_m2) : null } } });
}));

/** Racks and shelves with each shelf's crop and capacity (FR-016 growing layers). */
verticalFarms.get('/:id/structure', requirePermission('vertical.view'), ah(async (req, res) => {
  const f = await getScoped(req, 'vertical_facilities', idParam(req), 'vertical facility');
  const racks = await db.query<any[]>('SELECT * FROM vertical_racks WHERE vertical_facility_id = ? ORDER BY id', [f.id]);
  const shelves = racks.length ? await db.query<any[]>(`SELECT s.*, c.code AS crop_code, c.common_name AS crop_name FROM vertical_shelves s LEFT JOIN crops c ON c.id = s.crop_id
                                                        WHERE s.vertical_rack_id IN (?) ORDER BY s.vertical_rack_id, s.level_no`, [racks.map((r) => r.id)]) : [];
  const withCap = shelves.map((s) => ({ ...s, plant_capacity: s.plants_per_m2 != null && s.growing_area_m2 != null ? Math.floor(Number(s.growing_area_m2) * Number(s.plants_per_m2)) : null }));
  const byCrop: Record<string, { shelves: number; area_m2: number; plants: number }> = {};
  for (const s of withCap) {
    const k = s.crop_name || '(unassigned)';
    byCrop[k] = byCrop[k] || { shelves: 0, area_m2: 0, plants: 0 };
    byCrop[k].shelves++; byCrop[k].area_m2 = r2(byCrop[k].area_m2 + Number(s.growing_area_m2 || 0)); byCrop[k].plants += s.plant_capacity || 0;
  }
  const objects: LayoutObject[] = racks.map((r) => ({ id: `rack-${r.id}`, type: 'rack', label: r.rack_code, x: Number(r.x_m), y: Number(r.y_m), w: Number(r.depth_m), l: Number(r.length_m),
    height: Number(r.height_m), crop_code: (withCap.find((s) => s.vertical_rack_id === r.id && s.crop_code) || {} as any).crop_code }));
  res.json({ data: { racks: racks.map((r) => ({ ...r, shelves: withCap.filter((s) => s.vertical_rack_id === r.id) })),
    by_crop: Object.entries(byCrop).map(([crop, v]) => ({ crop, ...v })),
    document: racks.length ? { schema: 'clis.layout/1', units: 'm', field: { width: Number(f.width_m), length: Number(f.length_m) }, grid: 0.1, objects } : null } });
}));

/** Assign a crop (or none) and density to chosen shelves: by rack ids and level range. */
verticalFarms.put('/:id/shelves', requirePermission('vertical.edit'), ah(async (req, res) => {
  const f = await getScoped(req, 'vertical_facilities', idParam(req), 'vertical facility');
  const d = validate<any>(req.body, { rack_ids: { type: 'array' }, level_from: { type: 'integer', min: 1 }, level_to: { type: 'integer', min: 1 },
    crop_id: { type: 'integer', min: 1 }, plants_per_m2: { type: 'number', min: 0.1, max: 2000 } });
  const racks = await db.query<any[]>('SELECT id FROM vertical_racks WHERE vertical_facility_id = ?', [f.id]);
  const all = racks.map((r) => r.id);
  const chosen: number[] = d.rack_ids && d.rack_ids.length ? d.rack_ids.map(Number) : all;
  if (!chosen.length) throw badRequest('generate the racks first');
  if (chosen.some((id) => all.indexOf(id) < 0)) throw badRequest('a rack is not part of this facility');
  if (d.level_from && d.level_to && d.level_to < d.level_from) throw badRequest('level_to must be >= level_from');
  if (d.crop_id && !(await one(db, 'SELECT id FROM crops WHERE id = ? AND (organization_id IS NULL OR organization_id = ?)', [d.crop_id, f.organization_id]))) throw badRequest('crop not found');
  const r = await db.query<any>(`UPDATE vertical_shelves SET crop_id = ?, plants_per_m2 = COALESCE(?, plants_per_m2), updated_at = UTC_TIMESTAMP()
                                  WHERE vertical_rack_id IN (?) AND level_no >= ? AND level_no <= ?`,
    [d.crop_id || null, d.plants_per_m2 != null ? d.plants_per_m2 : null, chosen, d.level_from || 1, d.level_to || 10000]);
  await audit(req, 'assign_shelves', 'vertical_facility', f.id, { after: { ...d, shelves: r.affectedRows }, orgId: f.organization_id });
  res.json({ data: { updated: r.affectedRows } });
}));

verticalFarms.get('/:id/lights', requirePermission('vertical.view'), ah(async (req, res) => {
  const f = await getScoped(req, 'vertical_facilities', idParam(req), 'vertical facility');
  const rows = await db.query<any[]>(`SELECT l.*, s.level_no, s.growing_area_m2, r.rack_code FROM grow_lights l JOIN vertical_shelves s ON s.id = l.vertical_shelf_id
                                       JOIN vertical_racks r ON r.id = s.vertical_rack_id WHERE r.vertical_facility_id = ? ORDER BY r.id, s.level_no, l.id`, [f.id]);
  const groups = groupLights(rows, (l) => `level ${l.level_no}`, (l) => (l.growing_area_m2 != null ? Number(l.growing_area_m2) : null), (l) => `${l.rack_code}/${l.level_no}`);
  res.json({ data: { lights: rows.slice(0, 2000), ...lightingSummary(groups) } });
}));

/** Fit one fixture per chosen shelf (rack ids + level range, default all shelves). */
verticalFarms.post('/:id/lights', requirePermission('vertical.edit'), ah(async (req, res) => {
  const f = await getScoped(req, 'vertical_facilities', idParam(req), 'vertical facility');
  const d = validate<any>(req.body, { ...LIGHT_SCHEMA, rack_ids: { type: 'array' }, level_from: { type: 'integer', min: 1 }, level_to: { type: 'integer', min: 1 }, per_shelf: { type: 'integer', min: 1, max: 20 } });
  const shelves = await db.query<any[]>(`SELECT s.id FROM vertical_shelves s JOIN vertical_racks r ON r.id = s.vertical_rack_id
                                          WHERE r.vertical_facility_id = ? AND (? IS NULL OR r.id IN (?)) AND s.level_no >= ? AND s.level_no <= ?`,
    [f.id, d.rack_ids && d.rack_ids.length ? 1 : null, d.rack_ids && d.rack_ids.length ? d.rack_ids.map(Number) : [0], d.level_from || 1, d.level_to || 10000]);
  if (!shelves.length) throw badRequest('no shelves match (generate the racks first)');
  const n = d.per_shelf || 1;
  if (shelves.length * n > 5000) throw badRequest('more than 5000 fixtures in one request');
  const ids = await insertLights(req, f.organization_id, shelves.flatMap((s) => Array.from({ length: n }, () => ({ vertical_shelf_id: s.id }))), d, 'vertical_facility', f.id);
  res.status(201).json({ data: { created: ids.length } });
}));

verticalFarms.use('/', crudRouter({
  table: 'vertical_facilities', entity: 'vertical_facility', module: 'vertical', filters: ['farm_id'], parents: { farm_id: 'farms' },
  schema: {
    farm_id: { type: 'integer', required: true, min: 1 }, name: { type: 'string', required: true },
    length_m: { type: 'number', required: true, min: 1 }, width_m: { type: 'number', required: true, min: 1 },
    height_m: { type: 'number', required: true, min: 1, max: 100 }, floor_no: { type: 'integer' }, building_type: { type: 'string', maxLength: 64 },
  },
}));

// ------------------------------------------------------------------ soil
export const soil = Router();

soil.get('/samples', requirePermission('soil.view'), ah(async (req, res) => {
  const s = scopeSql(req, 's');
  const field = queryId(req, 'field_id');
  const zone = queryId(req, 'soil_zone_id');
  res.json({ data: await db.query(
    `SELECT s.*, z.name AS zone_name, r.texture_class, r.ph, r.organic_matter_pct, r.n_mg_kg, r.p_mg_kg, r.k_mg_kg, r.ec_ds_m, r.moisture_pct
       FROM soil_samples s LEFT JOIN soil_test_results r ON r.soil_sample_id = s.id LEFT JOIN soil_zones z ON z.id = s.soil_zone_id
      WHERE ${s.sql} AND (? IS NULL OR s.field_id = ?) AND (? IS NULL OR s.soil_zone_id = ?) ORDER BY s.sampled_on DESC LIMIT 500`, [...s.params, field, field, zone, zone]) });
}));

soil.post('/samples', requirePermission('soil.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    farm_id: { type: 'integer', required: true, min: 1 }, field_id: { type: 'integer', min: 1 }, soil_zone_id: { type: 'integer', min: 1 },
    sample_code: { type: 'string', required: true, maxLength: 64 }, sampled_on: { type: 'date', required: true },
    depth_from_cm: { type: 'number', min: 0 }, depth_to_cm: { type: 'number', min: 0 },
    latitude: { type: 'number', min: -90, max: 90 }, longitude: { type: 'number', min: -180, max: 180 }, lab_name: { type: 'string' },
    result: { type: 'object' },
  });
  const res0 = validate<any>(d.result || {}, {
    texture_class: { type: 'string', maxLength: 64 }, sand_pct: { type: 'number', min: 0, max: 100 }, silt_pct: { type: 'number', min: 0, max: 100 },
    clay_pct: { type: 'number', min: 0, max: 100 }, ph: { type: 'number', min: 0, max: 14 }, organic_matter_pct: { type: 'number', min: 0, max: 100 },
    n_mg_kg: { type: 'number', min: 0 }, p_mg_kg: { type: 'number', min: 0 }, k_mg_kg: { type: 'number', min: 0 },
    ec_ds_m: { type: 'number', min: 0, max: 100 }, moisture_pct: { type: 'number', min: 0, max: 100 },
  });
  const sum = ['sand_pct', 'silt_pct', 'clay_pct'].map((k) => res0[k]).filter((v) => v != null);
  if (sum.length === 3 && Math.abs(sum.reduce((a, b) => a + b, 0) - 100) > 2) throw badRequest('sand + silt + clay must add up to 100%');
  if (d.depth_from_cm != null && d.depth_to_cm != null && d.depth_to_cm <= d.depth_from_cm) throw badRequest('depth_to_cm must be greater than depth_from_cm');
  const farm = await getScoped(req, 'farms', d.farm_id, 'farm');
  if (d.field_id && !(await one(db, 'SELECT id FROM fields WHERE id = ? AND farm_id = ?', [d.field_id, farm.id]))) throw badRequest('field is not part of this farm');
  if (d.soil_zone_id && !(await one(db, 'SELECT id FROM soil_zones WHERE id = ? AND farm_id = ?', [d.soil_zone_id, farm.id]))) throw badRequest('soil zone is not part of this farm');
  if (!res0.texture_class && sum.length === 3) res0.texture_class = usdaTexture(res0.sand_pct, res0.clay_pct);
  const id = await transaction(async (q) => {
    const s = await q.query<any>(`INSERT INTO soil_samples (organization_id, farm_id, field_id, soil_zone_id, sample_code, sampled_on, depth_from_cm, depth_to_cm, latitude, longitude, lab_name, created_by)
                                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [farm.organization_id, farm.id, d.field_id, d.soil_zone_id, d.sample_code, d.sampled_on, d.depth_from_cm, d.depth_to_cm, d.latitude, d.longitude, d.lab_name, req.user!.id]);
    const cols = Object.keys(res0).filter((k) => res0[k] != null);
    if (cols.length) {
      await q.query(`INSERT INTO soil_test_results (soil_sample_id, ${cols.join(', ')}, created_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`,
        [s.insertId, ...cols.map((k) => res0[k]), req.user!.id]);
    }
    await audit(req, 'create', 'soil_sample', s.insertId, { after: { ...d, result: res0 }, orgId: farm.organization_id }, q);
    return s.insertId;
  });
  res.status(201).json({ data: { id, texture_class: res0.texture_class || null } });
}));

soil.use('/zones', crudRouter({
  table: 'soil_zones', entity: 'soil_zone', module: 'soil', filters: ['farm_id', 'soil_type_id'], orderBy: 't.name', parents: { farm_id: 'farms' },
  schema: { farm_id: { type: 'integer', required: true, min: 1 }, soil_type_id: { type: 'integer', min: 1 }, name: { type: 'string', required: true },
    geojson: { type: 'string', maxLength: 5000000 }, area_m2: { type: 'number', min: 0 } },
  prepare: async (d) => {
    if (d.soil_type_id && !(await one(db, 'SELECT id FROM soil_types WHERE id = ?', [d.soil_type_id]))) throw badRequest('soil type not found');
    return d;
  },
}));

// Soil classification catalogue (USDA texture classes, WRB reference groups). Shared reference data:
// everyone with soil.view can read it, only a super administrator can change it.
soil.get('/types', requirePermission('soil.view'), ah(async (_req, res) => {
  res.json({ data: await db.query('SELECT * FROM soil_types ORDER BY classification_system, name') });
}));
const SOIL_TYPE_SCHEMA = { code: { type: 'string' as const, required: true, maxLength: 64, pattern: /^[A-Z0-9_]+$/ }, name: { type: 'string' as const, required: true },
  classification_system: { type: 'string' as const, maxLength: 64 }, texture_class: { type: 'string' as const, maxLength: 64 }, description: { type: 'string' as const, maxLength: 5000 } };
const superOnly = (req: any) => { if (!req.user.isSuperAdmin) throw forbidden('soil types are shared reference data and can only be changed by a super administrator'); };
soil.post('/types', requirePermission('soil.create'), ah(async (req, res) => {
  superOnly(req);
  const d = validate<any>(req.body, SOIL_TYPE_SCHEMA);
  const r = await db.query<any>('INSERT INTO soil_types (code, name, classification_system, texture_class, description, created_by) VALUES (?,?,?,?,?,?)',
    [d.code, d.name, d.classification_system || null, d.texture_class || null, d.description || null, req.user!.id])
    .catch((e: any) => { if (e.code === 'ER_DUP_ENTRY') throw badRequest('soil type code already exists'); throw e; });
  await audit(req, 'create', 'soil_type', r.insertId, { after: d });
  res.status(201).json({ data: { id: r.insertId, ...d } });
}));
soil.put('/types/:id', requirePermission('soil.edit'), ah(async (req, res) => {
  superOnly(req);
  const id = idParam(req);
  const before = await one<any>(db, 'SELECT * FROM soil_types WHERE id = ?', [id]);
  if (!before) throw notFound('soil type');
  const d = validate<any>(req.body, SOIL_TYPE_SCHEMA, true);
  const cols = Object.keys(d);
  if (!cols.length) throw badRequest('no updatable fields given');
  await db.query(`UPDATE soil_types SET ${cols.map((c) => '`' + c + '` = ?').join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [...cols.map((c) => d[c]), id]);
  await audit(req, 'update', 'soil_type', id, { before, after: d });
  res.json({ data: { ...before, ...d } });
}));
soil.delete('/types/:id', requirePermission('soil.delete'), ah(async (req, res) => {
  superOnly(req);
  const id = idParam(req);
  const before = await one<any>(db, 'SELECT * FROM soil_types WHERE id = ?', [id]);
  if (!before) throw notFound('soil type');
  await db.query('DELETE FROM soil_types WHERE id = ?', [id]);
  await audit(req, 'delete', 'soil_type', id, { before });
  res.status(204).end();
}));

/** USDA soil texture triangle classification from sand and clay percentages. */
export function usdaTexture(sand: number, clay: number): string {
  const silt = 100 - sand - clay;
  if (silt + 1.5 * clay < 15) return 'sand';
  if (silt + 1.5 * clay >= 15 && silt + 2 * clay < 30) return 'loamy sand';
  if ((clay >= 7 && clay < 20 && sand > 52 && silt + 2 * clay >= 30) || (clay < 7 && silt < 50 && silt + 2 * clay >= 30)) return 'sandy loam';
  if (clay >= 7 && clay < 27 && silt >= 28 && silt < 50 && sand <= 52) return 'loam';
  if ((silt >= 50 && clay >= 12 && clay < 27) || (silt >= 50 && silt < 80 && clay < 12)) return 'silt loam';
  if (silt >= 80 && clay < 12) return 'silt';
  if (clay >= 20 && clay < 35 && silt < 28 && sand > 45) return 'sandy clay loam';
  if (clay >= 27 && clay < 40 && sand > 20 && sand <= 45) return 'clay loam';
  if (clay >= 27 && clay < 40 && sand <= 20) return 'silty clay loam';
  if (clay >= 35 && sand > 45) return 'sandy clay';
  if (clay >= 40 && silt >= 40) return 'silty clay';
  return 'clay';
}
