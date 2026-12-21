/**
 * FR-004 field subdivision into plots. The field boundary is projected to local
 * metres, cut by a rows x cols grid aligned to the field's bounding box (optionally
 * rotated to a row direction), clipped with Sutherland-Hodgman (clip window is a
 * convex cell, so concave fields are handled), and projected back to WGS84.
 */
import { fromLocalMetres, Position, toLocalMetres } from './geo';

type P = [number, number];

function clip(subject: P[], window: P[]): P[] {
  let out = subject;
  for (let i = 0; i < window.length; i++) {
    const a = window[i], b = window[(i + 1) % window.length];
    const inside = (p: P) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-9;
    const cross = (p: P, q: P): P => {
      const a1 = b[1] - a[1], b1 = a[0] - b[0], c1 = a1 * a[0] + b1 * a[1];
      const a2 = q[1] - p[1], b2 = p[0] - q[0], c2 = a2 * p[0] + b2 * p[1];
      const det = a1 * b2 - a2 * b1;
      return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det];
    };
    const input = out;
    out = [];
    if (!input.length) break;
    let prev = input[input.length - 1];
    for (const cur of input) {
      if (inside(cur)) {
        if (!inside(prev)) out.push(cross(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(cross(prev, cur));
      prev = cur;
    }
  }
  return out;
}

export function planarArea(ring: P[]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2;
}

/** Split a WGS84 polygon ring ([lng, lat], closed) into rows x cols plots. */
export function subdividePolygon(ring: Position[], rows: number, cols: number, angleDeg = 0, minAreaM2 = 1) {
  if (!(rows >= 1 && cols >= 1 && rows * cols <= 2500)) throw new RangeError('rows x cols must be between 1 and 2500');
  const origin = ring[0];
  const open = ring.slice(0, -1).map((p) => toLocalMetres(p, origin) as P);
  const a = (angleDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const rot = (p: P): P => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]; // into grid frame
  const unrot = (p: P): P => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
  const g = open.map(rot);
  const xs = g.map((p) => p[0]), ys = g.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const dx = (maxX - minX) / cols, dy = (maxY - minY) / rows;
  const plots: { code: string; row: number; col: number; area_m2: number; ring: [number, number][] }[] = [];
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      const x0 = minX + k * dx, y0 = minY + r * dy;
      const cell: P[] = [[x0, y0], [x0 + dx, y0], [x0 + dx, y0 + dy], [x0, y0 + dy]];
      const piece = clip(g, cell);
      const area = piece.length >= 3 ? planarArea(piece) : 0;
      if (area < minAreaM2) continue;
      const geo = piece.map((p) => fromLocalMetres(unrot(p), origin));
      geo.push(geo[0]);
      plots.push({ code: `R${r + 1}C${k + 1}`, row: r + 1, col: k + 1, area_m2: Math.round(area * 100) / 100, ring: geo });
    }
  }
  return { plots, field_area_m2: Math.round(planarArea(open) * 100) / 100 };
}
