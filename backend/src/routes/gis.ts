import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Request, Router } from 'express';
import { config } from '../config';
import { db, transaction } from '../db';
import { ah, badRequest, idParam, notFound, validate, queryId } from '../http';
import { Crs, crsFromCode, crsFromWkt, fromWgs84, geojsonDeclaredCrs, looksGeographic, reprojectGeoJSON, SUPPORTED_CRS, toWgs84 } from '../lib/crs';
import { Raster, readGeoTiff } from '../lib/geotiff';
import { rasterCrs, renderRaster } from '../lib/raster';
import { shapefileToGeoJSON } from '../lib/shapefile';
import { unzip } from '../lib/unzip';
import { geoJSONToKml, kmlToGeoJSON } from '../lib/kml';
import { bbox, distance, distanceToGeometry, geometryArea, geometryLength, pointInGeometry, Position, validateGeoJSON, validateGeometry, vertexCentroid } from '../lib/geo';
import { areaSummary } from '../lib/units';
import { audit } from '../middleware/audit';
import { orgScope, requirePermission, scopeSql } from '../middleware/auth';
import { getScoped } from './crud';

const r = Router();
const MAX_IMPORT_FEATURES = 20000;

r.get('/layers', requirePermission('gis.view'), ah(async (req, res) => {
  const s = scopeSql(req, 'l');
  const farm = queryId(req, 'farm_id');
  const rows = await db.query<any[]>(
    `SELECT l.*, (SELECT COUNT(*) FROM gis_features f WHERE f.layer_id = l.id) AS feature_count
       FROM gis_layers l WHERE ${s.sql} AND (? IS NULL OR l.farm_id = ?) ORDER BY l.z_order, l.name`, [...s.params, farm, farm]);
  res.json({ data: rows.map(({ local_path, ...l }) => l) }); // server file paths stay on the server
}));

r.post('/validate', requirePermission('gis.view'), (req, res) => {
  res.json({ data: validateGeoJSON(req.body && req.body.geojson !== undefined ? req.body.geojson : req.body) });
});

r.post('/measure-area', requirePermission('gis.view'), (req, res) => {
  const g = geomOf(req.body && req.body.geometry);
  const errors = validateGeometry(g);
  if (errors.length) throw badRequest('invalid geometry', errors);
  res.json({ data: { ...areaSummary(geometryArea(g)), perimeter_m: round(geometryLength(g)), method: 'spherical excess on authalic sphere (R=6371007.2 m)' } });
});

r.post('/measure-distance', requirePermission('gis.view'), (req, res) => {
  const pts: Position[] = req.body && req.body.coordinates;
  const g = { type: 'LineString', coordinates: pts };
  const errors = validateGeometry(g);
  if (errors.length) throw badRequest('coordinates must be [[lng, lat], ...] with at least 2 positions', errors);
  const segments = pts.slice(1).map((p, i) => round(distance(pts[i], p)));
  res.json({ data: { total_m: round(geometryLength(g)), segments_m: segments, method: 'haversine (R=6371008.8 m)' } });
});

r.get('/features', requirePermission('gis.view'), ah(async (req, res) => {
  const s = scopeSql(req, 'f');
  const where = [s.sql];
  const params = [...s.params];
  const layerId = queryId(req, 'layer_id');
  if (layerId) { where.push('f.layer_id = ?'); params.push(layerId); }
  if (req.query.bbox) {
    const b = String(req.query.bbox).split(',').map(Number);
    if (b.length !== 4 || b.some((x) => !isFinite(x))) throw badRequest('bbox must be minLng,minLat,maxLng,maxLat');
    where.push('f.max_lng >= ? AND f.min_lng <= ? AND f.max_lat >= ? AND f.min_lat <= ?');
    params.push(b[0], b[2], b[1], b[3]);
  }
  const rows = await db.query<any[]>(`SELECT f.* FROM gis_features f WHERE ${where.join(' AND ')} LIMIT 5000`, params);
  res.json({
    type: 'FeatureCollection',
    features: rows.map((x) => ({ type: 'Feature', id: x.id, geometry: JSON.parse(x.geojson),
      properties: { ...(x.properties ? JSON.parse(x.properties) : {}), name: x.name, layer_id: x.layer_id, area_m2: x.area_m2, length_m: x.length_m } })),
  });
}));

r.post('/features', requirePermission('gis.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    layer_id: { type: 'integer', required: true, min: 1 }, name: { type: 'string' },
    geometry: { type: 'object', required: true }, properties: { type: 'object' },
  });
  const layer = await getScoped(req, 'gis_layers', d.layer_id, 'layer');
  const errors = validateGeometry(d.geometry);
  if (errors.length) throw badRequest('invalid geometry', errors);
  const id = await insertFeature(db, layer, d.geometry, d.name, d.properties, req.user!.id);
  await audit(req, 'create', 'gis_feature', id, { orgId: layer.organization_id });
  res.status(201).json({ data: { id } });
}));

/** Empty vector layer for features drawn on the map (lines, points, polygons). */
r.post('/layers', requirePermission('gis.create'), ah(async (req, res) => {
  const d = validate<any>(req.body, { name: { type: 'string', required: true }, farm_id: { type: 'integer', min: 1 } });
  const orgId = d.farm_id ? (await getScoped(req, 'farms', d.farm_id, 'farm')).organization_id : orgScope(req);
  if (!orgId) throw badRequest('choose a farm (super administrators have no default organisation)');
  const l = await db.query<any>(`INSERT INTO gis_layers (organization_id, farm_id, name, layer_type, crs, z_order, is_visible, created_by)
                                 VALUES (?, ?, ?, 'vector', 'EPSG:4326', 0, 1, ?)`, [orgId, d.farm_id || null, d.name, req.user!.id]);
  await audit(req, 'create', 'gis_layer', l.insertId, { after: d, orgId });
  res.status(201).json({ data: { id: l.insertId } });
}));

r.put('/features/:id', requirePermission('gis.edit'), ah(async (req, res) => {
  const f = await getScoped(req, 'gis_features', idParam(req), 'feature');
  const d = validate<any>(req.body, { name: { type: 'string' }, properties: { type: 'object' } }, true);
  await db.query('UPDATE gis_features SET name = COALESCE(?, name), properties = COALESCE(?, properties), updated_at = UTC_TIMESTAMP() WHERE id = ?',
    [d.name === undefined ? null : d.name, d.properties ? JSON.stringify(d.properties) : null, f.id]);
  await audit(req, 'update', 'gis_feature', f.id, { before: { name: f.name, properties: f.properties }, after: d, orgId: f.organization_id });
  res.json({ data: { id: f.id } });
}));

r.delete('/features/:id', requirePermission('gis.delete'), ah(async (req, res) => {
  const f = await getScoped(req, 'gis_features', idParam(req), 'feature');
  await db.query('DELETE FROM gis_features WHERE id = ?', [f.id]);
  await audit(req, 'delete', 'gis_feature', f.id, { before: { layer_id: f.layer_id, name: f.name, geojson: f.geojson }, orgId: f.organization_id });
  res.status(204).end();
}));

/**
 * Spatial analysis (FR-005): which features of a layer lie inside a polygon (by their vertex
 * centroid), and the nearest features to a point with distances. Results are read-only.
 */
r.post('/analysis', requirePermission('gis.view'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    operation: { type: 'string', required: true, enum: ['within', 'nearest'] }, layer_id: { type: 'integer', min: 1 },
    geometry: { type: 'object' }, point: { type: 'array' }, limit: { type: 'integer', min: 1, max: 100 },
  });
  const s = scopeSql(req, 'f');
  const where = [s.sql], params: any[] = [...s.params];
  if (d.layer_id) { where.push('f.layer_id = ?'); params.push(d.layer_id); }
  if (d.operation === 'within') {
    const g = geomOf(d.geometry);
    if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) throw badRequest('within needs a Polygon or MultiPolygon geometry');
    const errs = validateGeometry(g); if (errs.length) throw badRequest('invalid geometry', errs);
    const [x0, y0, x1, y1] = bbox(g);
    where.push('f.max_lng >= ? AND f.min_lng <= ? AND f.max_lat >= ? AND f.min_lat <= ?'); params.push(x0, x1, y0, y1);
    const rows = await db.query<any[]>(`SELECT f.id, f.layer_id, f.name, f.feature_type, f.geojson, f.area_m2, f.length_m FROM gis_features f WHERE ${where.join(' AND ')} LIMIT 20000`, params);
    const inside = rows.filter((x) => pointInGeometry(vertexCentroid(JSON.parse(x.geojson)), g));
    const byType: Record<string, number> = {};
    for (const x of inside) byType[x.feature_type] = (byType[x.feature_type] || 0) + 1;
    res.json({ data: { operation: 'within', count: inside.length, by_type: byType,
      total_area_m2: round(inside.reduce((t, x) => t + Number(x.area_m2 || 0), 0)), total_length_m: round(inside.reduce((t, x) => t + Number(x.length_m || 0), 0)),
      features: inside.slice(0, 500).map((x) => ({ id: x.id, layer_id: x.layer_id, name: x.name, type: x.feature_type, area_m2: x.area_m2, length_m: x.length_m })),
      method: 'feature counted when its vertex centroid lies inside the polygon' } });
    return;
  }
  const p = d.point;
  if (!p || p.length < 2 || !isFinite(Number(p[0])) || !isFinite(Number(p[1])) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90) throw badRequest('nearest needs point [lng, lat]');
  const pt: Position = [Number(p[0]), Number(p[1])];
  // search a growing box so huge layers are not scanned whole
  let rows: any[] = [];
  for (const deg of [0.01, 0.05, 0.25, 2]) {
    rows = await db.query<any[]>(`SELECT f.id, f.layer_id, f.name, f.feature_type, f.geojson FROM gis_features f
                                    WHERE ${where.join(' AND ')} AND f.max_lng >= ? AND f.min_lng <= ? AND f.max_lat >= ? AND f.min_lat <= ? LIMIT 5000`,
      [...params, pt[0] - deg, pt[0] + deg, pt[1] - deg, pt[1] + deg]);
    if (rows.length >= (d.limit || 5)) break;
  }
  const ranked = rows.map((x) => ({ id: x.id, layer_id: x.layer_id, name: x.name, type: x.feature_type, distance_m: round(distanceToGeometry(pt, JSON.parse(x.geojson))) }))
    .sort((a, b) => a.distance_m - b.distance_m).slice(0, d.limit || 5);
  res.json({ data: { operation: 'nearest', point: pt, features: ranked, method: 'shortest distance to vertices and segments in a local tangent plane (0 inside polygons)' } });
}));

/** FR-005 / FR-033: GeoJSON import. Validated as a whole before anything is inserted. */
r.post('/import', requirePermission('gis.import'), ah(async (req, res) => {
  const d = validate<any>(req.body, {
    layer_name: { type: 'string', required: true }, farm_id: { type: 'integer', min: 1 },
    geojson: { type: 'object', required: true }, source_crs: { type: 'string', maxLength: 64 },
  });
  const result = await importCollection(req, d.layer_name, d.farm_id, toWgs84Collection(d.geojson, d.source_crs), 'geojson');
  res.status(201).json({ data: result });
}));

/**
 * Bring a collection to WGS 84: an explicit source CRS wins, then a legacy GeoJSON "crs"
 * member; otherwise coordinates must already look like lon/lat.
 */
function toWgs84Collection(g: any, source?: string | null, prjWkt?: string | null) {
  let crs: Crs | null;
  try {
    crs = source ? crsFromCode(source) : prjWkt ? crsFromWkt(prjWkt) : geojsonDeclaredCrs(g);
  } catch (e) { throw badRequest((e as Error).message); }
  if (!crs || crs.kind === 'geographic') {
    if (!looksGeographic(g)) throw badRequest('coordinates are not longitude/latitude: choose the source coordinate system (e.g. a UTM zone)');
    const { crs: _drop, ...rest } = g || {};
    return { data: g && g.type === 'FeatureCollection' ? rest : g, note: crs && crs.note };
  }
  const out = reprojectGeoJSON(g, (x, y) => toWgs84(x, y, crs!));
  return { data: out, note: crs.note, from: crs.code };
}

/** Shared by GeoJSON and KML import: validate everything first, then insert in one transaction. */
async function importCollection(req: Request, layerName: string, farmId: number | undefined, input: any, format: string) {
  const geojson = input && input.data !== undefined && !input.type ? input.data : input;
  const crsNote = input && input.data !== undefined && !input.type ? { note: input.note || null, reprojected_from: input.from || null } : {};
  const check = validateGeoJSON(geojson);
  if (!check.valid) throw badRequest(`${format} failed validation; nothing was imported`, check.errors.slice(0, 50));
  const features: any[] = geojson.type === 'FeatureCollection' ? geojson.features
    : geojson.type === 'Feature' ? [geojson] : [{ type: 'Feature', geometry: geojson, properties: {} }];
  if (!features.length) throw badRequest('no features to import');
  if (features.length > MAX_IMPORT_FEATURES) throw badRequest(`too many features (max ${MAX_IMPORT_FEATURES})`);
  const orgId = orgScope(req, true)!;
  if (farmId) await getScoped(req, 'farms', farmId, 'farm');
  return transaction(async (q) => {
    const l = await q.query<any>(`INSERT INTO gis_layers (organization_id, farm_id, name, layer_type, crs, is_visible, z_order, created_by)
                                  VALUES (?, ?, ?, 'vector', 'EPSG:4326', 1, 0, ?)`, [orgId, farmId || null, layerName, req.user!.id]);
    const layer = { id: l.insertId, organization_id: orgId };
    for (const f of features) await insertFeature(q, layer, f.geometry, f.properties && f.properties.name, f.properties, req.user!.id);
    await audit(req, 'import', 'gis_layer', l.insertId, { after: { layer_name: layerName, features: features.length, format }, orgId }, q);
    return { layer_id: l.insertId, imported: features.length, ...crsNote };
  });
}

/** FR-005: KML import (sent as text). Coordinates in KML are always WGS84 lon,lat[,alt]. */
r.post('/import-kml', requirePermission('gis.import'), ah(async (req, res) => {
  const d = validate<any>(req.body, { layer_name: { type: 'string', required: true }, farm_id: { type: 'integer', min: 1 },
    kml: { type: 'string', required: true, maxLength: 20_000_000 } });
  let fc: any;
  try { fc = kmlToGeoJSON(d.kml); } catch (e) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
  res.status(201).json({ data: await importCollection(req, d.layer_name, d.farm_id, fc, 'KML') });
}));

/** FR-033: layer export as GeoJSON or KML. */
r.get('/layers/:id/export', requirePermission('gis.export'), ah(async (req, res) => {
  const layer = await getScoped(req, 'gis_layers', idParam(req), 'layer');
  const format = String(req.query.format || 'geojson');
  if (['geojson', 'kml'].indexOf(format) < 0) throw badRequest('format must be geojson or kml');
  const rows = await db.query<any[]>('SELECT * FROM gis_features WHERE layer_id = ? ORDER BY id', [layer.id]);
  const fc = { type: 'FeatureCollection', features: rows.map((x) => ({ type: 'Feature', id: x.id, geometry: JSON.parse(x.geojson),
    properties: { ...(x.properties ? JSON.parse(x.properties) : {}), name: x.name } })) };
  await audit(req, 'export', 'gis_layer', layer.id, { after: { format, features: rows.length }, orgId: layer.organization_id });
  const base = String(layer.name).replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) || 'layer';
  if (format === 'kml') {
    res.setHeader('Content-Type', 'application/vnd.google-earth.kml+xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.kml"`);
    return res.send(geoJSONToKml(fc, layer.name));
  }
  res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${base}.geojson"`);
  res.send(JSON.stringify(fc));
}));


// ------------------------------------------------------------------ CRS management (FR-005)
r.get('/crs', requirePermission('gis.view'), (_req, res) => res.json({ data: SUPPORTED_CRS }));

r.get('/crs/suggest', requirePermission('gis.view'), (req, res) => {
  const lon = Number(req.query.lon), lat = Number(req.query.lat);
  if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 84)) throw badRequest('give lon and lat (UTM covers 80°S-84°N)');
  const z = Math.min(60, Math.floor((lon + 180) / 6) + 1);
  res.json({ data: { code: `EPSG:${(lat < 0 ? 32700 : 32600) + z}`, zone: z, hemisphere: lat < 0 ? 'S' : 'N' } });
});

/** Convert coordinates between supported systems (via WGS 84). */
r.post('/transform', requirePermission('gis.view'), (req, res) => {
  const d = validate<any>(req.body, { from: { type: 'string', required: true, maxLength: 64 }, to: { type: 'string', required: true, maxLength: 64 }, coordinates: { type: 'array', required: true } });
  if (d.coordinates.length > 10000) throw badRequest('at most 10000 coordinates per request');
  let a: Crs, b: Crs;
  try { a = crsFromCode(d.from); b = crsFromCode(d.to); } catch (e) { throw badRequest((e as Error).message); }
  const out = d.coordinates.map((p: any, i: number) => {
    if (!Array.isArray(p) || p.length < 2 || !isFinite(Number(p[0])) || !isFinite(Number(p[1]))) throw badRequest(`coordinate ${i + 1} must be [x, y]`);
    const [lon, lat] = toWgs84(Number(p[0]), Number(p[1]), a!);
    if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 90)) throw badRequest(`coordinate ${i + 1} is outside the valid range of ${a!.code}`);
    const [x, y] = fromWgs84(lon, lat, b!);
    const dp = b!.kind === 'geographic' ? 8 : 3;
    return [Number(x.toFixed(dp)), Number(y.toFixed(dp))];
  });
  res.json({ data: { from: a!.code, to: b!.code, coordinates: out, notes: [a!.note, b!.note].filter(Boolean) } });
});

// ------------------------------------------------------------------ file import: KMZ, zipped shapefile, KML, GeoJSON (FR-005, FR-033)
r.post('/import-file', requirePermission('gis.import'), ah(async (req, res) => {
  const d = validate<any>(req.body, { layer_name: { type: 'string', required: true }, farm_id: { type: 'integer', min: 1 },
    filename: { type: 'string', maxLength: 255 }, data_base64: { type: 'string', required: true, maxLength: 28_000_000 }, source_crs: { type: 'string', maxLength: 64 } });
  const buf = Buffer.from(d.data_base64, 'base64');
  if (!buf.length) throw badRequest('empty file');
  let fc: any, format: string, prj: string | null = null;
  try {
    if (buf.readUInt32LE(0) === 0x04034b50) {
      const entries = unzip(buf, { only: (n) => /\.(kml|shp|dbf|prj|cpg)$/i.test(n) && !/(^|\/)__MACOSX\//.test(n) });
      const kml = entries.find((e) => /\.kml$/i.test(e.name));
      const shps = entries.filter((e) => /\.shp$/i.test(e.name));
      if (shps.length) {
        if (shps.length > 1) throw new RangeError(`the archive holds ${shps.length} shapefiles; zip one layer at a time`);
        const stem = shps[0].name.replace(/\.shp$/i, '').toLowerCase();
        const part = (ext: string) => entries.find((e) => e.name.toLowerCase() === `${stem}.${ext}`);
        const dbf = part('dbf'), prjE = part('prj'), cpg = part('cpg');
        fc = shapefileToGeoJSON(shps[0].data, dbf && dbf.data, cpg && cpg.data.toString('latin1'));
        prj = prjE ? prjE.data.toString('latin1') : null;
        format = 'shapefile';
      } else if (kml) { fc = kmlToGeoJSON(kml.data.toString('utf8')); format = 'KMZ'; }
      else throw new RangeError('the ZIP holds neither a .kml (KMZ) nor a .shp shapefile');
    } else {
      const text = buf.toString('utf8');
      if (/^\s*(<\?xml[^>]*>\s*)?<kml[\s>]/i.test(text)) { fc = kmlToGeoJSON(text); format = 'KML'; }
      else { try { fc = JSON.parse(text); } catch { throw new RangeError('unrecognised file: expected GeoJSON, KML, KMZ or a zipped shapefile'); } format = 'GeoJSON'; }
    }
  } catch (e) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
  if ((format === 'KML' || format === 'KMZ') && d.source_crs) throw badRequest('KML is always WGS 84; do not give a source CRS');
  if (format === 'shapefile' && !prj && !d.source_crs && !looksGeographic(fc)) throw badRequest('the shapefile has no .prj: choose its coordinate system');
  const result = await importCollection(req, d.layer_name, d.farm_id, toWgs84Collection(fc, d.source_crs, prj), format);
  res.status(201).json({ data: { ...result, format, skipped_null_shapes: fc.skipped_null_shapes || 0 } });
}));

// ------------------------------------------------------------------ raster layers (GeoTIFF, FR-005 local raster visualisation)
const rasterDir = (org: number | null) => path.join(config.storageDir, 'gis', 'rasters', String(org || 0));

r.post('/rasters', requirePermission('gis.import'), ah(async (req, res) => {
  const d = validate<any>(req.body, { name: { type: 'string', required: true }, farm_id: { type: 'integer', min: 1 },
    data_base64: { type: 'string', required: true, maxLength: 28_000_000 }, source_crs: { type: 'string', maxLength: 64 } });
  const buf = Buffer.from(d.data_base64, 'base64');
  let raster: Raster, crs: Crs, img: ReturnType<typeof renderRaster>;
  try {
    raster = readGeoTiff(buf);
    crs = rasterCrs(raster, d.source_crs);
    img = renderRaster(raster, crs);
  } catch (e) { if (e instanceof RangeError) throw badRequest(e.message); throw e; }
  const orgId = orgScope(req, true)!;
  if (d.farm_id) await getScoped(req, 'farms', d.farm_id, 'farm');
  const dir = rasterDir(orgId);
  fs.mkdirSync(dir, { recursive: true });
  const stem = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(path.join(dir, `${stem}.tif`), buf);
  fs.writeFileSync(path.join(dir, `${stem}.png`), img.png);
  const style = { image: `${stem}.png`, bounds: img.bounds, kind: img.kind, width: raster.width, height: raster.height, bits: raster.bits,
    format: raster.format, stretch: img.stretch, opacity: 0.75, pixel_size: [raster.geo!.sx, raster.geo!.sy], note: crs.note || null };
  const id = await transaction(async (q) => {
    const l = await q.query<any>(`INSERT INTO gis_layers (organization_id, farm_id, name, layer_type, crs, local_path, style, z_order, is_visible, created_by)
                                  VALUES (?, ?, ?, 'raster', ?, ?, ?, 0, 1, ?)`, [orgId, d.farm_id || null, d.name, crs.code, path.join(dir, `${stem}.tif`), JSON.stringify(style), req.user!.id]);
    await audit(req, 'import', 'gis_layer', l.insertId, { after: { name: d.name, raster: `${raster.width}x${raster.height}`, crs: crs.code }, orgId }, q);
    return l.insertId as number;
  });
  res.status(201).json({ data: { layer_id: id, ...style, crs: crs.code } });
}));

/** PNG preview of a raster layer, aligned for Web Mercator map display. */
r.get('/layers/:id/image', requirePermission('gis.view'), ah(async (req, res) => {
  const layer = await getScoped(req, 'gis_layers', idParam(req), 'layer');
  if (layer.layer_type !== 'raster' || !layer.style) throw notFound('raster image');
  const style = JSON.parse(layer.style);
  if (!/^[a-f0-9]{24}\.png$/.test(style.image)) throw notFound('raster image');
  const file = path.join(rasterDir(layer.organization_id), style.image);
  if (!fs.existsSync(file)) throw notFound('raster image file');
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(file).pipe(res);
}));

r.put('/layers/:id', requirePermission('gis.edit'), ah(async (req, res) => {
  const layer = await getScoped(req, 'gis_layers', idParam(req), 'layer');
  const d = validate<any>(req.body, { name: { type: 'string' }, is_visible: { type: 'boolean' }, z_order: { type: 'integer', min: -100, max: 100 },
    opacity: { type: 'number', min: 0, max: 1 } }, true);
  let style = layer.style;
  if (d.opacity != null && style) { const st = JSON.parse(style); st.opacity = d.opacity; style = JSON.stringify(st); }
  await db.query('UPDATE gis_layers SET name = COALESCE(?, name), is_visible = COALESCE(?, is_visible), z_order = COALESCE(?, z_order), style = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
    [d.name || null, d.is_visible == null ? null : d.is_visible ? 1 : 0, d.z_order == null ? null : d.z_order, style, layer.id]);
  await audit(req, 'update', 'gis_layer', layer.id, { before: { name: layer.name, is_visible: layer.is_visible }, after: d, orgId: layer.organization_id });
  res.json({ data: { id: layer.id, ...d } });
}));

r.delete('/layers/:id', requirePermission('gis.delete'), ah(async (req, res) => {
  const layer = await getScoped(req, 'gis_layers', idParam(req), 'layer');
  await transaction(async (q) => {
    await q.query('DELETE FROM gis_layers WHERE id = ?', [layer.id]); // features cascade
    await audit(req, 'delete', 'gis_layer', layer.id, { before: { name: layer.name, layer_type: layer.layer_type }, orgId: layer.organization_id }, q);
  });
  if (layer.layer_type === 'raster' && layer.style) {
    const st = JSON.parse(layer.style);
    const dir = rasterDir(layer.organization_id);
    if (/^[a-f0-9]{24}\.png$/.test(st.image)) for (const f of [st.image, st.image.replace(/\.png$/, '.tif')]) fs.unlink(path.join(dir, f), () => undefined);
  }
  res.status(204).end();
}));

async function insertFeature(q: typeof db, layer: any, g: any, name: any, props: any, userId: number) {
  const [minX, minY, maxX, maxY] = bbox(g);
  const r2 = await q.query<any>(
    `INSERT INTO gis_features (organization_id, layer_id, feature_type, name, properties, geojson, min_lat, min_lng, max_lat, max_lng, area_m2, length_m, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [layer.organization_id, layer.id, g.type, name ? String(name).slice(0, 191) : null, props ? JSON.stringify(props) : null, JSON.stringify(g),
      minY, minX, maxY, maxX, round(geometryArea(g)), round(geometryLength(g)), userId]);
  return r2.insertId as number;
}

function geomOf(g: any) { return g && g.type === 'Feature' ? g.geometry : g; }
const round = (v: number) => Math.round(v * 100) / 100;
export default r;
