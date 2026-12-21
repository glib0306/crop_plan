/**
 * FR-017 orchard / plantation layout.
 * Planting systems and density (trees/ha = 10 000 / area per tree):
 *   square / rectangular : area = row spacing x tree spacing
 *   triangular (equilateral, hexagonal): area = (√3/2) s²   -> 15.5% more trees than square
 *   quincunx             : square plus one tree in the centre of each square (density x ~2)
 * Optional pollinizers: every n-th tree in every row is a pollinizer variety.
 * Row orientation: rows run along a bearing measured clockwise from north (0 = N–S rows,
 * 90 = E–W rows). For a non-zero bearing the planting grid is laid out in the rotated frame,
 * centred on the block, and only trees inside the block minus headlands and borders are kept.
 */
import { LayoutObject } from '../../../shared/layout';

export type OrchardSystem = 'square' | 'rectangular' | 'triangular' | 'quincunx';

export interface OrchardInput {
  width: number; length: number;                // block size, m (x = east, y = north)
  row_spacing: number; tree_spacing: number;    // m
  system: OrchardSystem;
  headland?: number; border?: number;           // m
  pollinizer_every?: number;                    // e.g. 9 -> 1 in 9 trees
  crop_code?: string; tree_height?: number;
  row_bearing_deg?: number;                     // 0-180, clockwise from north
}

export function orchardLayout(i: OrchardInput) {
  if (!(i.width > 0 && i.length > 0 && i.row_spacing > 0 && i.tree_spacing > 0)) throw new RangeError('dimensions and spacings must be > 0');
  const head = i.headland || 0, border = i.border || 0;
  const W = i.width - 2 * border, L = i.length - 2 * head;
  if (W <= 0 || L <= 0) throw new RangeError('block too small for headland/border');
  const rs = i.system === 'square' || i.system === 'quincunx' ? i.tree_spacing : i.system === 'triangular' ? (Math.sqrt(3) / 2) * i.tree_spacing : i.row_spacing;
  const ts = i.tree_spacing;
  const trees: Tree[] = [];
  const nRows = Math.floor(W / rs) + 1;
  const nPer = Math.floor(L / ts) + 1;
  const x0 = border + (W - (nRows - 1) * rs) / 2;
  const y0 = head + (L - (nPer - 1) * ts) / 2;
  let k = 0;
  const pol = i.pollinizer_every && i.pollinizer_every > 1 ? i.pollinizer_every : 0;
  const bearing = ((i.row_bearing_deg || 0) % 180 + 180) % 180;
  if (bearing > 1e-9) return rotatedLayout(i, rs, ts, pol, bearing);
  for (let rIdx = 0; rIdx < nRows; rIdx++) {
    const shift = i.system === 'triangular' && rIdx % 2 === 1 ? ts / 2 : 0;
    const count = shift ? Math.floor((L - shift) / ts) + 1 : nPer;
    for (let t = 0; t < count; t++) {
      const y = y0 + shift + t * ts;
      if (y > head + L + 1e-9) continue;
      // pollinizers placed on a staggered pattern so each main tree is near one
      const isPol = pol ? (t + rIdx * Math.ceil(pol / 3)) % pol === 0 : false;
      trees.push({ x: round(x0 + rIdx * rs), y: round(y), row: rIdx + 1, pos: t, pollinizer: isPol });
      k++;
    }
    if (i.system === 'quincunx' && rIdx < nRows - 1) {
      for (let t = 0; t < nPer - 1; t++) trees.push({ x: round(x0 + rIdx * rs + rs / 2), y: round(y0 + t * ts + ts / 2), row: rIdx + 1, pos: t + 0.5, pollinizer: false });
    }
  }
  return finish(i, trees, rs, ts, nRows, 0);
}

interface Tree { x: number; y: number; row: number; pos: number; pollinizer: boolean }

/** Rotated block: grid in (u across rows, v along rows) about the block centre, clipped to the plantable area. */
function rotatedLayout(i: OrchardInput, rs: number, ts: number, pol: number, bearing: number) {
  const head = i.headland || 0, border = i.border || 0;
  const cx = i.width / 2, cy = i.length / 2;
  const th = (bearing * Math.PI) / 180;
  const along = [Math.sin(th), Math.cos(th)], across = [Math.cos(th), -Math.sin(th)];
  const R = Math.hypot(i.width, i.length) / 2;
  const nU = Math.ceil(R / rs), nV = Math.ceil(R / ts) + 1;
  const inside = (x: number, y: number) => x >= border - 1e-9 && x <= i.width - border + 1e-9 && y >= head - 1e-9 && y <= i.length - head + 1e-9;
  // The grid can sit on the centre or half a spacing off it; keep the phase that fits the most trees.
  const place = (pu: number, pv: number) => {
    const out: Tree[] = [];
    for (let ru = -nU; ru <= nU; ru++) {
      const shift = i.system === 'triangular' && Math.abs(ru) % 2 === 1 ? ts / 2 : 0;
      const pts: [number, number][] = [];
      for (let tv = -nV; tv <= nV; tv++) pts.push([ru * rs + pu, tv * ts + shift + pv]);
      if (i.system === 'quincunx') for (let tv = -nV; tv < nV; tv++) pts.push([ru * rs + rs / 2 + pu, tv * ts + ts / 2 + pv]);
      for (const [u, v] of pts) {
        const x = cx + u * across[0] + v * along[0], y = cy + u * across[1] + v * along[1];
        if (inside(x, y)) out.push({ x: round(x), y: round(y), row: ru, pos: (v - pv) / ts, pollinizer: false });
      }
    }
    return out;
  };
  let raw: Tree[] = [];
  for (const pu of [0, rs / 2]) for (const pv of [0, ts / 2]) { const t = place(pu, pv); if (t.length > raw.length) raw = t; }
  // renumber rows 1..n in the order they occur across the block, positions along each row
  const rowsUsed = Array.from(new Set(raw.map((t) => t.row))).sort((a, b) => a - b);
  const rowNo = new Map(rowsUsed.map((r, k) => [r, k + 1]));
  const trees: Tree[] = [];
  for (const r of rowsUsed) {
    const inRow = raw.filter((t) => t.row === r).sort((a, b) => a.pos - b.pos);
    const first = Math.floor((inRow.length ? inRow[0].pos : 0) + 1e-9);
    for (const t of inRow) {
      const idx = Math.round(t.pos - first);
      const isMain = Math.abs(t.pos - Math.round(t.pos)) < 1e-6 || i.system === 'triangular';
      trees.push({ ...t, row: rowNo.get(r)!, pos: t.pos - first, pollinizer: pol && isMain ? (idx + (rowNo.get(r)! - 1) * Math.ceil(pol / 3)) % pol === 0 : false });
    }
  }
  return finish(i, trees, rs, ts, rowsUsed.length, bearing);
}

function finish(i: OrchardInput, trees: Tree[], rs: number, ts: number, nRows: number, bearing: number) {
  const area = i.width * i.length;
  const cell = i.system === 'triangular' ? (Math.sqrt(3) / 2) * ts * ts : i.system === 'quincunx' ? (ts * ts) / 2 : rs * ts;
  const canopy = Math.min(rs, ts) * 0.9;
  const seen = new Map<string, number>();
  const objects: LayoutObject[] = trees.map((t) => {
    // id carries row and position so tree registration can rebuild rows for any bearing
    const base = `tree-r${t.row}-p${Math.round(t.pos * 2)}`;
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    return {
      id: n > 1 ? `${base}-${n}` : base, type: 'tree', x: round(t.x - canopy / 2), y: round(t.y - canopy / 2), w: round(canopy), l: round(canopy),
      height: i.tree_height || 4, crop_code: i.crop_code, color: t.pollinizer ? '#F9A825' : undefined, label: undefined,
    };
  });
  return {
    trees: trees.length,
    pollinizers: trees.filter((t) => t.pollinizer).length,
    rows: nRows,
    row_bearing_deg: bearing,
    density_trees_per_ha: Math.round(10000 / cell),
    actual_trees_per_ha: Math.round((trees.length / area) * 10000),
    positions: trees,
    document: { schema: 'clis.layout/1' as const, units: 'm' as const, field: { width: i.width, length: i.length }, grid: 1, objects },
  };
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Pollination compatibility between a main variety and its pollinizer (FR-017).
 * crop_varieties.pollination_group holds "<incompatibility group>/<flowering group>", either part optional:
 *  - flowering group: a number (e.g. apple bloom groups 1-7). Bloom must overlap: |a - b| <= 1.
 *  - incompatibility group: a label (e.g. sweet cherry S-allele group "I", "S1S3"). Varieties in the
 *    same group cannot pollinate each other. "SC" (self-compatible) is compatible with any group.
 * The same variety never counts as its own pollinizer, unless it is self-compatible.
 * Missing groups give compatible = null (unknown) rather than a guess.
 */
export function pollinationCheck(main: { id?: number; name: string; pollination_group?: string | null }, pz: { id?: number; name: string; pollination_group?: string | null }) {
  const parse = (g?: string | null) => {
    const out: { label: string | null; bloom: number | null } = { label: null, bloom: null };
    for (const part of String(g || '').split('/').map((x) => x.trim()).filter(Boolean)) {
      if (/^\d+(\.\d+)?$/.test(part)) out.bloom = Number(part); else out.label = part.toUpperCase();
    }
    return out;
  };
  const a = parse(main.pollination_group), b = parse(pz.pollination_group);
  const notes: string[] = [];
  let ok: boolean | null = true;
  const selfCompatible = a.label === 'SC';
  if ((main.id != null && main.id === pz.id) || main.name === pz.name) {
    if (!selfCompatible) return { compatible: false, notes: [`${main.name} cannot pollinate itself (not marked self-compatible "SC")`] };
    notes.push(`${main.name} is self-compatible`);
  }
  if (a.bloom == null || b.bloom == null) { ok = null; notes.push('flowering group missing for one variety: bloom overlap not checked'); }
  else if (Math.abs(a.bloom - b.bloom) > 1) { ok = false; notes.push(`flowering groups ${a.bloom} and ${b.bloom} are more than one group apart: bloom periods may not overlap`); }
  else notes.push(`flowering groups ${a.bloom} and ${b.bloom} overlap`);
  if (a.label && b.label && a.label !== 'SC' && b.label !== 'SC') {
    if (a.label === b.label) { ok = false; notes.push(`both varieties are in incompatibility group ${a.label}: they cannot pollinate each other`); }
    else notes.push(`incompatibility groups ${a.label} and ${b.label} differ`);
  } else if (!a.label && !b.label && ok !== false) notes.push('no incompatibility group recorded');
  return { compatible: ok, notes };
}
