/**
 * FR-033 KML import/export (OGC KML 2.2 subset: Placemark with Point, LineString,
 * Polygon (outer + inner boundaries) and MultiGeometry). No external dependency.
 * KML coordinates are "lon,lat[,alt]" in WGS84, the same as GeoJSON.
 */
const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
const esc = (s: string) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' } as any)[c]);

function coords(block: string): number[][] {
  const m = /<coordinates[^>]*>([\s\S]*?)<\/coordinates>/i.exec(block);
  if (!m) throw new RangeError('geometry without <coordinates>');
  return m[1].trim().split(/\s+/).filter(Boolean).map((t) => {
    const p = t.split(',').map(Number);
    if (p.length < 2 || p.some((v) => !isFinite(v))) throw new RangeError(`invalid KML coordinate "${t}"`);
    return p.length > 2 ? [p[0], p[1], p[2]] : [p[0], p[1]];
  });
}

function all(re: RegExp, s: string): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  const g = new RegExp(re.source, re.flags.indexOf('g') >= 0 ? re.flags : re.flags + 'g');
  while ((m = g.exec(s))) out.push(m[1]);
  return out;
}

function geometries(pm: string): any[] {
  const geoms: any[] = [];
  for (const b of all(/<Point[^>]*>([\s\S]*?)<\/Point>/i, pm)) geoms.push({ type: 'Point', coordinates: coords(b)[0] });
  for (const b of all(/<LineString[^>]*>([\s\S]*?)<\/LineString>/i, pm)) geoms.push({ type: 'LineString', coordinates: coords(b) });
  for (const b of all(/<Polygon[^>]*>([\s\S]*?)<\/Polygon>/i, pm)) {
    const outer = all(/<outerBoundaryIs[^>]*>([\s\S]*?)<\/outerBoundaryIs>/i, b);
    if (!outer.length) throw new RangeError('Polygon without outerBoundaryIs');
    const rings = [coords(outer[0]), ...all(/<innerBoundaryIs[^>]*>([\s\S]*?)<\/innerBoundaryIs>/i, b).map(coords)];
    // KML rings should be closed; close them if a producer omitted it.
    for (const r of rings) { const f = r[0], l = r[r.length - 1]; if (f[0] !== l[0] || f[1] !== l[1]) r.push(f.slice()); }
    geoms.push({ type: 'Polygon', coordinates: rings });
  }
  return geoms;
}

export function kmlToGeoJSON(kml: string) {
  if (!/<kml[\s>]/i.test(kml)) throw new RangeError('not a KML document');
  if (/<!ENTITY/i.test(kml)) throw new RangeError('KML with DTD entities is rejected');
  const features: any[] = [];
  for (const pm of all(/<Placemark[^>]*>([\s\S]*?)<\/Placemark>/i, kml)) {
    const nameM = /<name[^>]*>([\s\S]*?)<\/name>/i.exec(pm);
    const descM = /<description[^>]*>([\s\S]*?)<\/description>/i.exec(pm);
    const props: Record<string, any> = {};
    if (nameM) props.name = decode(nameM[1]);
    if (descM) props.description = decode(descM[1]);
    for (const d of all(/<Data\s+([\s\S]*?)<\/Data>/i, pm)) {
      const n = /name="([^"]*)"/.exec(d), v = /<value>([\s\S]*?)<\/value>/i.exec(d);
      if (n && v) props[n[1]] = decode(v[1]);
    }
    for (const d of all(/<SimpleData\s+([\s\S]*?)<\/SimpleData>/i, pm)) {
      const m = /name="([^"]*)"\s*>([\s\S]*)/.exec(d);
      if (m) props[m[1]] = decode(m[2]);
    }
    const geoms = geometries(pm);
    if (!geoms.length) continue;
    const types = new Set(geoms.map((g) => g.type));
    let geometry: any;
    if (geoms.length === 1) geometry = geoms[0];
    else if (types.size === 1 && types.has('Polygon')) geometry = { type: 'MultiPolygon', coordinates: geoms.map((g) => g.coordinates) };
    else if (types.size === 1 && types.has('LineString')) geometry = { type: 'MultiLineString', coordinates: geoms.map((g) => g.coordinates) };
    else if (types.size === 1 && types.has('Point')) geometry = { type: 'MultiPoint', coordinates: geoms.map((g) => g.coordinates) };
    else { geoms.forEach((g) => features.push({ type: 'Feature', properties: props, geometry: g })); continue; }
    features.push({ type: 'Feature', properties: props, geometry });
  }
  return { type: 'FeatureCollection', features };
}

const c = (p: number[]) => p.slice(0, 3).join(',');
function geomToKml(g: any): string {
  switch (g.type) {
    case 'Point': return `<Point><coordinates>${c(g.coordinates)}</coordinates></Point>`;
    case 'LineString': return `<LineString><coordinates>${g.coordinates.map(c).join(' ')}</coordinates></LineString>`;
    case 'Polygon': return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${g.coordinates[0].map(c).join(' ')}</coordinates></LinearRing></outerBoundaryIs>${
      g.coordinates.slice(1).map((r: number[][]) => `<innerBoundaryIs><LinearRing><coordinates>${r.map(c).join(' ')}</coordinates></LinearRing></innerBoundaryIs>`).join('')}</Polygon>`;
    case 'MultiPoint': case 'MultiLineString': case 'MultiPolygon': {
      const t = g.type.slice(5);
      return `<MultiGeometry>${g.coordinates.map((cc: any) => geomToKml({ type: t, coordinates: cc })).join('')}</MultiGeometry>`;
    }
    default: throw new RangeError(`cannot export ${g.type} to KML`);
  }
}

export function geoJSONToKml(fc: { features: any[] }, name = 'CLIS export') {
  const pms = fc.features.map((f) => {
    const p = f.properties || {};
    const data = Object.entries(p).filter(([k, v]) => k !== 'name' && v != null && typeof v !== 'object')
      .map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(String(v))}</value></Data>`).join('');
    return `<Placemark>${p.name ? `<name>${esc(p.name)}</name>` : ''}${data ? `<ExtendedData>${data}</ExtendedData>` : ''}${geomToKml(f.geometry)}</Placemark>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(name)}</name>${pms.join('\n')}</Document></kml>\n`;
}
