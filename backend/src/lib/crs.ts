/**
 * Coordinate reference systems (FR-005 "CRS management"), fully offline.
 *
 * Supported:
 *  - EPSG:4326 WGS 84 geographic (lon, lat)
 *  - EPSG:3857 Web Mercator (spherical, R = 6378137 m)
 *  - UTM on WGS 84: EPSG:326zz (north) / 327zz (south)
 *  - UTM on GRS 80 datums that agree with WGS 84 to about 1-2 m and are treated as WGS 84
 *    (a warning is returned): NAD83 EPSG:269zz (zones 1-23 N), ETRS89 EPSG:258zz (28-38 N),
 *    GDA94 / MGA EPSG:283zz (48-58 S).
 * Other datums (e.g. Arc 1960, ED50, NAD27, Clarke 1880 systems) need a datum shift and are
 * rejected with a clear message rather than silently placed hundreds of metres off.
 *
 * UTM uses the USGS series of Snyder (1987, "Map Projections - A Working Manual", pp. 61-64),
 * accurate to well under a millimetre inside a zone.
 */

export interface Crs {
  code: string;             // EPSG:xxxx
  name: string;
  kind: 'geographic' | 'mercator' | 'utm';
  zone?: number;
  south?: boolean;
  ellipsoid?: { a: number; f: number };
  note?: string;            // datum approximation warning
}

const WGS84 = { a: 6378137, f: 1 / 298.257223563 };
const GRS80 = { a: 6378137, f: 1 / 298.257222101 };
const R_MERC = 6378137;

function utm(code: number, zone: number, south: boolean, datum: string, ell = WGS84, note?: string): Crs {
  if (!(zone >= 1 && zone <= 60)) throw new RangeError(`invalid UTM zone ${zone}`);
  return { code: `EPSG:${code}`, name: `${datum} / UTM zone ${zone}${south ? 'S' : 'N'}`, kind: 'utm', zone, south, ellipsoid: ell, note };
}
const APPROX = (d: string) => `${d} is treated as WGS 84 (difference about 1-2 m); fine for farm planning, not for survey-grade work`;

/** Parse "EPSG:32636", "32636", "urn:ogc:def:crs:EPSG::32636", "CRS84" etc. */
export function crsFromCode(input: string | number): Crs {
  const s = String(input).trim();
  if (/^(urn:ogc:def:crs:OGC:1\.3:)?CRS84$/i.test(s)) return crsFromCode(4326);
  const m = /(?:EPSG)?[:\s]*:*(\d{4,6})$/i.exec(s);
  if (!m) throw new RangeError(`unrecognised CRS "${s.slice(0, 60)}"; use an EPSG code such as EPSG:4326 or EPSG:32636`);
  const c = Number(m[1]);
  if (c === 4326) return { code: 'EPSG:4326', name: 'WGS 84', kind: 'geographic' };
  if (c === 4269 || c === 4258 || c === 4283) return { code: 'EPSG:4326', name: 'WGS 84', kind: 'geographic', note: APPROX(c === 4269 ? 'NAD83' : c === 4258 ? 'ETRS89' : 'GDA94') };
  if (c === 3857 || c === 900913 || c === 3785 || c === 102100) return { code: 'EPSG:3857', name: 'WGS 84 / Pseudo-Mercator', kind: 'mercator' };
  if (c >= 32601 && c <= 32660) return utm(c, c - 32600, false, 'WGS 84');
  if (c >= 32701 && c <= 32760) return utm(c, c - 32700, true, 'WGS 84');
  if (c >= 26901 && c <= 26923) return utm(c, c - 26900, false, 'NAD83', GRS80, APPROX('NAD83'));
  if (c >= 25828 && c <= 25838) return utm(c, c - 25800, false, 'ETRS89', GRS80, APPROX('ETRS89'));
  if (c >= 28348 && c <= 28358) return utm(c, c - 28300, true, 'GDA94 / MGA', GRS80, APPROX('GDA94'));
  throw new RangeError(`EPSG:${c} is not supported offline (supported: 4326, 3857, WGS 84 UTM 326xx/327xx, NAD83 UTM 269xx, ETRS89 UTM 258xx, GDA94 MGA 283xx)`);
}

/** Detect the CRS of an ESRI .prj / OGC WKT string. */
export function crsFromWkt(wkt: string): Crs {
  const w = wkt.replace(/\s+/g, ' ');
  const name = (/^\s*(?:PROJCS|PROJCRS|GEOGCS|GEOGCRS|GEODCRS)\s*\[\s*"([^"]*)"/i.exec(w) || [])[1] || '';
  const n = name.replace(/_/g, ' ');
  const zm = /UTM zone (\d{1,2})\s*([NS])?/i.exec(n) || /MGA zone (\d{1,2})/i.exec(n);
  if (/^\s*(PROJCS|PROJCRS)/i.test(w)) {
    if (/(Pseudo[- ]Mercator|Mercator Auxiliary Sphere|Popular Visualisation|Web Mercator)/i.test(n + ' ' + w)) return crsFromCode(3857);
    if (zm) {
      const zone = Number(zm[1]);
      const south = /MGA/i.test(n) ? true : (zm[2] || '').toUpperCase() === 'S' || /false_northing"?\s*,\s*10000000/i.test(w);
      if (/WGS ?(19)?84/i.test(n)) return crsFromCode((south ? 32700 : 32600) + zone);
      if (/NAD ?(19)?83/i.test(n) && !south) return crsFromCode(26900 + zone);
      if (/ETRS ?(19)?89/i.test(n) && !south) return crsFromCode(25800 + zone);
      if (/GDA ?(19)?94/i.test(n)) return crsFromCode(28300 + zone);
      throw new RangeError(`projection "${name}" uses a datum that needs a datum shift; reproject the file to WGS 84 (or WGS 84 / UTM) first`);
    }
    // last AUTHORITY / ID in a PROJCS is the CRS's own code
    const auth = w.match(/(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/gi);
    if (auth) return crsFromCode(/(\d+)"?\s*\]$/.exec(auth[auth.length - 1])![1]);
    throw new RangeError(`projection "${name || 'unknown'}" is not supported offline`);
  }
  if (/^\s*(GEOGCS|GEOGCRS|GEODCRS)/i.test(w)) {
    if (/WGS ?(19)?84|WGS_1984/i.test(w)) return crsFromCode(4326);
    if (/NAD ?(19)?83|North American 1983/i.test(w)) return crsFromCode(4269);
    if (/ETRS ?(19)?89|European Terrestrial Reference System 1989/i.test(w)) return crsFromCode(4258);
    if (/GDA ?(19)?94|Geocentric Datum of Australia 1994/i.test(w)) return crsFromCode(4283);
    throw new RangeError(`geographic CRS "${name}" needs a datum shift; reproject the file to WGS 84 first`);
  }
  throw new RangeError('not a WKT coordinate system');
}

export const SUPPORTED_CRS = [
  { code: 'EPSG:4326', name: 'WGS 84 (longitude, latitude)' },
  { code: 'EPSG:3857', name: 'WGS 84 / Pseudo-Mercator (web maps)' },
  { code: 'EPSG:326zz', name: 'WGS 84 / UTM zone zz N (32601-32660)' },
  { code: 'EPSG:327zz', name: 'WGS 84 / UTM zone zz S (32701-32760)' },
  { code: 'EPSG:269zz', name: 'NAD83 / UTM zone zz N (treated as WGS 84)' },
  { code: 'EPSG:258zz', name: 'ETRS89 / UTM zone zz N (treated as WGS 84)' },
  { code: 'EPSG:283zz', name: 'GDA94 / MGA zone zz (treated as WGS 84)' },
];

/** UTM zone for a longitude (no Norway/Svalbard exceptions). */
export function utmZoneFor(lon: number, lat: number): Crs {
  const zone = Math.min(60, Math.floor((lon + 180) / 6) + 1);
  return crsFromCode((lat < 0 ? 32700 : 32600) + zone);
}

const D2R = Math.PI / 180;

function utmForward(lon: number, lat: number, c: Crs): [number, number] {
  const { a, f } = c.ellipsoid!;
  const k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const e4 = e2 * e2, e6 = e4 * e2;
  const phi = lat * D2R, lam0 = ((c.zone! - 1) * 6 - 180 + 3) * D2R;
  const s = Math.sin(phi), co = Math.cos(phi), t = Math.tan(phi);
  const N = a / Math.sqrt(1 - e2 * s * s), T = t * t, C = ep2 * co * co, A = (lon * D2R - lam0) * co;
  const M = a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi) - (35 * e6 / 3072) * Math.sin(6 * phi));
  const x = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
  let y = k0 * (M + N * t * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
  if (c.south) y += 10000000;
  return [x, y];
}

function utmInverse(x: number, y: number, c: Crs): [number, number] {
  const { a, f } = c.ellipsoid!;
  const k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const e4 = e2 * e2, e6 = e4 * e2;
  const M = (c.south ? y - 10000000 : y) / k0;
  const mu = M / (a * (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(p1), co = Math.cos(p1), t = Math.tan(p1);
  const C1 = ep2 * co * co, T1 = t * t, N1 = a / Math.sqrt(1 - e2 * s * s), R1 = a * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5);
  const D = (x - 500000) / (N1 * k0);
  const phi = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
  const lam = (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / co;
  return [((c.zone! - 1) * 6 - 180 + 3) + lam / D2R, phi / D2R];
}

/** Project a WGS 84 lon/lat into crs. */
export function fromWgs84(lon: number, lat: number, c: Crs): [number, number] {
  if (c.kind === 'geographic') return [lon, lat];
  if (c.kind === 'mercator') {
    const la = Math.max(-85.05112878, Math.min(85.05112878, lat));
    return [R_MERC * lon * D2R, R_MERC * Math.log(Math.tan(Math.PI / 4 + (la * D2R) / 2))];
  }
  return utmForward(lon, lat, c);
}

/** Unproject crs coordinates to WGS 84 lon/lat. */
export function toWgs84(x: number, y: number, c: Crs): [number, number] {
  if (c.kind === 'geographic') return [x, y];
  if (c.kind === 'mercator') return [x / R_MERC / D2R, (2 * Math.atan(Math.exp(y / R_MERC)) - Math.PI / 2) / D2R];
  return utmInverse(x, y, c);
}

/** Reproject every position of a GeoJSON geometry / feature / collection (returns a copy). */
export function reprojectGeoJSON(g: any, fn: (x: number, y: number) => [number, number]): any {
  const pos = (p: number[]) => { const [x, y] = fn(p[0], p[1]); return p.length > 2 ? [x, y, ...p.slice(2)] : [x, y]; };
  const geom = (gm: any): any => {
    if (!gm) return gm;
    switch (gm.type) {
      case 'Point': return { ...gm, coordinates: pos(gm.coordinates) };
      case 'MultiPoint': case 'LineString': return { ...gm, coordinates: gm.coordinates.map(pos) };
      case 'MultiLineString': case 'Polygon': return { ...gm, coordinates: gm.coordinates.map((l: any) => l.map(pos)) };
      case 'MultiPolygon': return { ...gm, coordinates: gm.coordinates.map((pl: any) => pl.map((l: any) => l.map(pos))) };
      case 'GeometryCollection': return { ...gm, geometries: gm.geometries.map(geom) };
      default: return gm;
    }
  };
  if (g.type === 'FeatureCollection') { const { crs, ...rest } = g; return { ...rest, features: g.features.map((f: any) => ({ ...f, geometry: geom(f.geometry) })) }; }
  if (g.type === 'Feature') return { ...g, geometry: geom(g.geometry) };
  return geom(g);
}

/** CRS named inside a (pre-2016) GeoJSON "crs" member, if any. */
export function geojsonDeclaredCrs(g: any): Crs | null {
  const n = g && g.crs && g.crs.properties && g.crs.properties.name;
  return n ? crsFromCode(String(n)) : null;
}

/** True when every position looks like lon/lat. Used to catch projected files imported without a CRS. */
export function looksGeographic(g: any): boolean {
  let ok = true;
  reprojectGeoJSON(g, (x, y) => { if (!(Math.abs(x) <= 180 && Math.abs(y) <= 90)) ok = false; return [x, y]; });
  return ok;
}
