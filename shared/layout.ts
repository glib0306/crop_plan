/**
 * Authoritative layout geometry shared by the API, the 2D designer and the 3D view
 * (FR-006 / FR-007: one source of geometry). Everything is in local metres:
 * x = east, y = north, origin at the field's south-west corner.
 * A layout document is stored verbatim in layout_versions.document.
 */
export type LayoutObjectType =
  | 'bed' | 'path' | 'road' | 'building' | 'greenhouse' | 'tree_row' | 'tree'
  | 'water_tank' | 'pipe' | 'pump' | 'hydro_channel' | 'rack';

export interface LayoutObject {
  id: string;
  type: LayoutObjectType;
  label?: string;
  x: number; // south-west corner before rotation
  y: number;
  w: number; // east-west extent
  l: number; // north-south extent
  rotation?: number; // degrees, counter-clockwise about the object centre
  height?: number; // metres (3D)
  layer?: string;
  crop_code?: string;
  color?: string;
  row_spacing?: number; // metres, rows run along l
  plant_spacing?: number; // metres, along each row
  arrangement?: 'rectangular' | 'triangular';
}

export interface LayoutDocument {
  schema: 'clis.layout/1';
  units: 'm';
  origin?: [number, number]; // lng, lat of local (0,0) when georeferenced
  field: { width: number; length: number; boundary?: [number, number][] };
  grid?: number;
  /** Optional elevation grid (row-major, row 0 = south edge), heights in metres relative to base_elevation_m. */
  terrain?: LayoutTerrain;
  /** Optional irrigation network (FR-020) drawn over the same local frame. */
  network?: import('./network').IrrigationNetwork;
  objects: LayoutObject[];
}

export interface LayoutTerrain { nx: number; ny: number; cell: number; z: number[]; base_elevation_m?: number }

/** Bilinear height at local (x, y) metres; 0 when there is no terrain. Points outside the grid are clamped to its edge. */
export function heightAt(t: LayoutTerrain | undefined, x: number, y: number): number {
  if (!t || !t.z || t.z.length !== t.nx * t.ny || t.nx < 1 || t.ny < 1) return 0;
  const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
  const gx = clamp(x / t.cell, t.nx - 1), gy = clamp(y / t.cell, t.ny - 1);
  const i0 = Math.floor(gx), j0 = Math.floor(gy);
  const i1 = Math.min(i0 + 1, t.nx - 1), j1 = Math.min(j0 + 1, t.ny - 1);
  const fx = gx - i0, fy = gy - j0;
  const z = (i: number, j: number) => t.z[j * t.nx + i];
  return (z(i0, j0) * (1 - fx) + z(i1, j0) * fx) * (1 - fy) + (z(i0, j1) * (1 - fx) + z(i1, j1) * fx) * fy;
}

export interface Issue { severity: 'error' | 'warning'; object?: string; message: string }

export function emptyLayout(width = 100, length = 60): LayoutDocument {
  return { schema: 'clis.layout/1', units: 'm', field: { width, length }, grid: 1, objects: [] };
}

export function corners(o: LayoutObject): [number, number][] {
  const cx = o.x + o.w / 2, cy = o.y + o.l / 2;
  const a = ((o.rotation || 0) * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return ([[-o.w / 2, -o.l / 2], [o.w / 2, -o.l / 2], [o.w / 2, o.l / 2], [-o.w / 2, o.l / 2]] as [number, number][])
    .map(([dx, dy]) => [cx + dx * c - dy * s, cy + dx * s + dy * c] as [number, number]);
}

function pointInPolygon(p: [number, number], poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function insideOrOnEdge(p: [number, number], poly: [number, number][], eps = 1e-6): boolean {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[j], [x2, y2] = poly[i];
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const cross = Math.abs((p[0] - x1) * (y2 - y1) - (p[1] - y1) * (x2 - x1)) / len;
    const within = p[0] >= Math.min(x1, x2) - eps && p[0] <= Math.max(x1, x2) + eps && p[1] >= Math.min(y1, y2) - eps && p[1] <= Math.max(y1, y2) + eps;
    if (cross <= eps && within) return true;
  }
  return pointInPolygon(p, poly);
}

/** Separating-axis test for two convex quadrilaterals. Touching edges do not count as overlap. */
export function overlaps(a: LayoutObject, b: LayoutObject, tol = 1e-6): boolean {
  const pa = corners(a), pb = corners(b);
  for (const poly of [pa, pb]) {
    for (let i = 0; i < 4; i++) {
      const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % 4];
      const nx = y2 - y1, ny = x1 - x2;
      const proj = (pts: [number, number][]) => pts.map(([x, y]) => x * nx + y * ny);
      const A = proj(pa), B = proj(pb);
      if (Math.max(...A) <= Math.min(...B) + tol || Math.max(...B) <= Math.min(...A) + tol) return false;
    }
  }
  return true;
}

/** Objects that may legitimately sit on top of others. */
const OVERLAY: LayoutObjectType[] = ['pipe', 'tree', 'pump'];

export function validateLayout(doc: LayoutDocument): { valid: boolean; issues: Issue[] } {
  const issues: Issue[] = [];
  if (!doc || doc.schema !== 'clis.layout/1') return { valid: false, issues: [{ severity: 'error', message: 'unknown layout schema' }] };
  const { width, length } = doc.field;
  if (!(width > 0 && length > 0)) issues.push({ severity: 'error', message: 'field width and length must be > 0' });
  const boundary = doc.field.boundary && doc.field.boundary.length >= 3
    ? doc.field.boundary : ([[0, 0], [width, 0], [width, length], [0, length]] as [number, number][]);
  const ids = new Set<string>();
  for (const o of doc.objects) {
    const name = o.label || `${o.type} ${o.id}`;
    if (ids.has(o.id)) issues.push({ severity: 'error', object: o.id, message: `duplicate object id ${o.id}` });
    ids.add(o.id);
    if (!(o.w > 0 && o.l > 0)) { issues.push({ severity: 'error', object: o.id, message: `${name}: size must be > 0` }); continue; }
    const outside = corners(o).some((p) => !insideOrOnEdge(p, boundary));
    if (outside) issues.push({ severity: 'error', object: o.id, message: `${name} extends outside the field boundary` });
    if (o.type === 'bed') {
      if (!o.crop_code) issues.push({ severity: 'warning', object: o.id, message: `${name} has no crop assigned` });
      if (o.row_spacing != null && o.row_spacing > o.w) issues.push({ severity: 'warning', object: o.id, message: `${name}: row spacing ${o.row_spacing} m is wider than the bed (${o.w} m)` });
      if (o.plant_spacing != null && o.plant_spacing <= 0) issues.push({ severity: 'error', object: o.id, message: `${name}: plant spacing must be > 0` });
    }
  }
  const solid = doc.objects.filter((o) => OVERLAY.indexOf(o.type) < 0 && o.w > 0 && o.l > 0);
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      if (overlaps(solid[i], solid[j])) {
        issues.push({ severity: 'error', object: solid[i].id,
          message: `${solid[i].label || solid[i].id} overlaps ${solid[j].label || solid[j].id}` });
      }
    }
  }
  return { valid: !issues.some((x) => x.severity === 'error'), issues };
}

export interface PlantRow { row: number; x1: number; y1: number; x2: number; y2: number; plants: [number, number][] }

/**
 * Generate plant rows and positions inside a bed. Rows run along the bed length (l);
 * the first row sits half a row spacing in from the edge so plants never touch the bed edge.
 */
export function generatePlantRows(o: LayoutObject): PlantRow[] {
  const rs = o.row_spacing, ps = o.plant_spacing;
  if (!rs || !ps || rs <= 0 || ps <= 0) return [];
  const tri = o.arrangement === 'triangular';
  const rowPitch = tri ? (Math.sqrt(3) / 2) * ps : rs;
  const nRows = Math.max(o.w >= rowPitch ? Math.floor(o.w / rowPitch) : 0, 0);
  const nPlants = Math.floor(o.l / ps);
  if (!nRows || !nPlants) return [];
  const cx = o.x + o.w / 2, cy = o.y + o.l / 2;
  const a = ((o.rotation || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const tf = (lx: number, ly: number): [number, number] => {
    const dx = lx - o.w / 2, dy = ly - o.l / 2;
    return [round(cx + dx * c - dy * s), round(cy + dx * s + dy * c)];
  };
  const xOff = (o.w - nRows * rowPitch) / 2 + rowPitch / 2;
  const rows: PlantRow[] = [];
  for (let r = 0; r < nRows; r++) {
    const lx = xOff + r * rowPitch;
    const shift = tri && r % 2 === 1 ? ps / 2 : 0;
    const count = tri && r % 2 === 1 ? Math.floor((o.l - ps / 2) / ps) : nPlants;
    const yOff = (o.l - nPlants * ps) / 2 + ps / 2 + shift;
    const plants: [number, number][] = [];
    for (let k = 0; k < count; k++) plants.push(tf(lx, yOff + k * ps));
    const p1 = tf(lx, 0), p2 = tf(lx, o.l);
    rows.push({ row: r + 1, x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], plants });
  }
  return rows;
}

export function layoutStatistics(doc: LayoutDocument) {
  const fieldArea = doc.field.width * doc.field.length;
  const byCrop: Record<string, { beds: number; area_m2: number; plants: number }> = {};
  let bedArea = 0;
  for (const o of doc.objects) {
    if (o.type !== 'bed') continue;
    bedArea += o.w * o.l;
    const k = o.crop_code || 'UNASSIGNED';
    byCrop[k] = byCrop[k] || { beds: 0, area_m2: 0, plants: 0 };
    byCrop[k].beds++;
    byCrop[k].area_m2 = round(byCrop[k].area_m2 + o.w * o.l);
    byCrop[k].plants += generatePlantRows(o).reduce((sum, r) => sum + r.plants.length, 0);
  }
  return { field_area_m2: round(fieldArea), cropped_area_m2: round(bedArea), utilization_pct: fieldArea ? round((bedArea / fieldArea) * 100) : 0, by_crop: byCrop };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
