/**
 * FR-003 / FR-007 terrain: ESRI ASCII grid (.asc) DEM parsing, slope and aspect.
 * ASCII grid is the simplest open DEM exchange format and needs no GDAL.
 * (GeoTIFF DEMs can be converted once with: gdal_translate -of AAIGrid dem.tif dem.asc)
 *
 * Slope uses Horn's (1981) 3x3 finite difference method, as in ArcGIS/GDAL:
 *   dz/dx = ((c + 2f + i) - (a + 2d + g)) / (8 * cellsize)
 *   dz/dy = ((g + 2h + i) - (a + 2b + c)) / (8 * cellsize)
 *   slope% = 100 * sqrt(dzdx² + dzdy²)
 */
export interface Grid { ncols: number; nrows: number; xll: number; yll: number; cellsize: number; nodata: number | null; z: Float64Array }

export function parseAsciiGrid(text: string): Grid {
  const tokens = text.trim().split(/\s+/);
  const hdr: Record<string, number> = {};
  let i = 0;
  while (i < tokens.length && /^[a-zA-Z_]+$/.test(tokens[i])) {
    hdr[tokens[i].toLowerCase()] = Number(tokens[i + 1]);
    i += 2;
  }
  const ncols = hdr.ncols, nrows = hdr.nrows, cellsize = hdr.cellsize;
  if (!(ncols > 0 && nrows > 0 && cellsize > 0)) throw new RangeError('not an ESRI ASCII grid (ncols/nrows/cellsize missing)');
  if (ncols * nrows > 4_000_000) throw new RangeError('grid too large (max 4 million cells); resample first');
  const xll = hdr.xllcorner != null ? hdr.xllcorner : hdr.xllcenter - cellsize / 2;
  const yll = hdr.yllcorner != null ? hdr.yllcorner : hdr.yllcenter - cellsize / 2;
  if (!isFinite(xll) || !isFinite(yll)) throw new RangeError('xllcorner/yllcorner missing');
  const vals = tokens.slice(i);
  if (vals.length !== ncols * nrows) throw new RangeError(`expected ${ncols * nrows} values, found ${vals.length}`);
  const z = new Float64Array(vals.length);
  for (let k = 0; k < vals.length; k++) {
    z[k] = Number(vals[k]);
    if (!isFinite(z[k])) throw new RangeError(`invalid value at cell ${k}`);
  }
  return { ncols, nrows, xll, yll, cellsize, nodata: hdr.nodata_value != null ? hdr.nodata_value : null, z };
}

/** Terrain statistics. `cellsizeMetres` must be given when the grid is in degrees. */
export function terrainStats(g: Grid, cellsizeMetres = g.cellsize) {
  const at = (r: number, c: number) => {
    const v = g.z[r * g.ncols + c];
    return g.nodata != null && v === g.nodata ? NaN : v;
  };
  let min = Infinity, max = -Infinity, sum = 0, n = 0;
  for (let k = 0; k < g.z.length; k++) {
    const v = g.z[k];
    if (g.nodata != null && v === g.nodata) continue;
    min = Math.min(min, v); max = Math.max(max, v); sum += v; n++;
  }
  if (!n) throw new RangeError('grid has no data cells');
  const slopes: number[] = [];
  const classes = { flat_0_2: 0, gentle_2_5: 0, moderate_5_10: 0, strong_10_15: 0, steep_15_30: 0, very_steep_30_plus: 0 };
  let aspectX = 0, aspectY = 0;
  for (let r = 1; r < g.nrows - 1; r++) {
    for (let c = 1; c < g.ncols - 1; c++) {
      const a = at(r - 1, c - 1), b = at(r - 1, c), cc = at(r - 1, c + 1), d = at(r, c - 1), f = at(r, c + 1), gg = at(r + 1, c - 1), h = at(r + 1, c), ii = at(r + 1, c + 1);
      if ([a, b, cc, d, f, gg, h, ii].some((v) => isNaN(v))) continue;
      const dzdx = ((cc + 2 * f + ii) - (a + 2 * d + gg)) / (8 * cellsizeMetres);
      // rows go north -> south in ASCII grids, so +dy (north) is the row above
      const dzdy = ((a + 2 * b + cc) - (gg + 2 * h + ii)) / (8 * cellsizeMetres);
      const s = 100 * Math.sqrt(dzdx * dzdx + dzdy * dzdy);
      slopes.push(s);
      if (s < 2) classes.flat_0_2++; else if (s < 5) classes.gentle_2_5++; else if (s < 10) classes.moderate_5_10++;
      else if (s < 15) classes.strong_10_15++; else if (s < 30) classes.steep_15_30++; else classes.very_steep_30_plus++;
      aspectX -= dzdx; aspectY -= dzdy; // downslope direction
    }
  }
  slopes.sort((p, q) => p - q);
  const total = slopes.length || 1;
  const aspect = (Math.atan2(aspectX, aspectY) * 180) / Math.PI;
  return {
    cells: n, min_elevation_m: round(min), max_elevation_m: round(max), mean_elevation_m: round(sum / n), relief_m: round(max - min),
    mean_slope_pct: round(slopes.reduce((s, v) => s + v, 0) / total), median_slope_pct: round(slopes[Math.floor(slopes.length / 2)] || 0),
    max_slope_pct: round(slopes[slopes.length - 1] || 0),
    slope_class_pct: Object.fromEntries(Object.entries(classes).map(([k, v]) => [k, round((v / total) * 100)])),
    mean_aspect_deg: slopes.length ? round((aspect + 360) % 360) : null,
    mechanisation_note: (slopes[Math.floor(slopes.length * 0.9)] || 0) > 15
      ? '10% of the area is steeper than 15%: contour planting or terracing advised; limited machinery access'
      : 'slopes are within normal limits for mechanised cropping',
  };
}

/** Downsample to at most maxCells per side for 3D display (layout doc.terrain), heights relative to minimum. */
export function terrainForLayout(g: Grid, maxSide = 64, cellsizeMetres = g.cellsize) {
  const step = Math.max(1, Math.ceil(Math.max(g.ncols, g.nrows) / maxSide));
  const nx = Math.ceil(g.ncols / step), ny = Math.ceil(g.nrows / step);
  let min = Infinity;
  for (const v of g.z) if (g.nodata == null || v !== g.nodata) min = Math.min(min, v);
  const z: number[] = [];
  // emit south -> north so row 0 is y = 0 in layout coordinates
  for (let j = ny - 1; j >= 0; j--) {
    for (let i = 0; i < nx; i++) {
      const v = g.z[Math.min(j * step, g.nrows - 1) * g.ncols + Math.min(i * step, g.ncols - 1)];
      z.push(g.nodata != null && v === g.nodata ? 0 : round(v - min));
    }
  }
  return { nx, ny, cell: cellsizeMetres * step, z, base_elevation_m: round(min) };
}

const round = (v: number) => Math.round(v * 100) / 100;
