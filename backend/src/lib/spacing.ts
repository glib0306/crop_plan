/**
 * FR-010 Plant spacing and population calculator.
 *
 * Rectangular / square:  population = usable area / (row spacing × plant spacing)   (SRS formula)
 * Triangular (equilateral, spacing s between all neighbours): each plant occupies
 *   a hexagonal cell of area (√3 / 2)·s², so population = usable area / (0.8660·s²).
 *
 * The density formula gives the theoretical population. When field dimensions are
 * known, a discrete count (whole rows × whole plants per row) is also returned,
 * because that is what can actually be planted.
 */
import { areaSummary, areaToM2, lengthToM, round, UnitSystem } from './units';

export type Arrangement = 'rectangular' | 'square' | 'triangular';

export interface SpacingInput {
  units?: UnitSystem;
  /** Either field dimensions (preferred) or a gross area. */
  field_length?: number;
  field_width?: number;
  gross_area?: number;
  row_spacing: number;
  plant_spacing: number;
  arrangement?: Arrangement;
  /** Uncropped strip at both ends of each row (turning space). */
  headland?: number;
  /** Uncropped strip along both long sides. */
  border?: number;
  /** Bed system: bed width + path width between beds. */
  bed_width?: number;
  path_width?: number;
  /** Any further unusable area (rocks, buildings, waterlogged spots). */
  unusable_area?: number;
  seeds_per_hill?: number;
  germination_pct?: number;
  field_establishment_pct?: number;
  seed_weight_g_per_1000?: number;
}

export interface SpacingResult {
  gross_area: ReturnType<typeof areaSummary>;
  usable_area: ReturnType<typeof areaSummary>;
  border_allowance_m2: number;
  bed_utilization_pct: number | null;
  density_plants_per_m2: number;
  density_plants_per_ha: number;
  population_theoretical: number;
  population_discrete: number | null;
  rows: number | null;
  plants_per_row: number | null;
  seeds_required: number;
  seed_kg: number | null;
  formula: string;
  warnings: string[];
}

export function calculateSpacing(input: SpacingInput): SpacingResult {
  const u: UnitSystem = input.units || 'metric';
  const warnings: string[] = [];
  const arrangement = input.arrangement || 'rectangular';
  const rs = lengthToM(num(input.row_spacing, 'row_spacing'), u);
  let ps = lengthToM(num(input.plant_spacing, 'plant_spacing'), u);
  if (rs <= 0 || ps <= 0) throw new RangeError('row_spacing and plant_spacing must be > 0');
  if (arrangement === 'square' && Math.abs(rs - ps) > 1e-9) {
    warnings.push('square arrangement: plant spacing set equal to row spacing');
    ps = rs;
  }
  const head = lengthToM(input.headland || 0, u);
  const border = lengthToM(input.border || 0, u);
  const unusable = areaToM2(input.unusable_area || 0, u);
  if (head < 0 || border < 0 || unusable < 0) throw new RangeError('allowances must be >= 0');

  let gross: number;
  let usableLen: number | null = null;
  let usableWid: number | null = null;
  if (input.field_length != null && input.field_width != null) {
    const L = lengthToM(input.field_length, u);
    const W = lengthToM(input.field_width, u);
    if (L <= 0 || W <= 0) throw new RangeError('field dimensions must be > 0');
    gross = L * W;
    usableLen = Math.max(L - 2 * head, 0);
    usableWid = Math.max(W - 2 * border, 0);
  } else if (input.gross_area != null) {
    gross = areaToM2(input.gross_area, u);
    if (gross <= 0) throw new RangeError('gross_area must be > 0');
    if (head || border) {
      // Without dimensions assume a square field to estimate the perimeter strip.
      const side = Math.sqrt(gross);
      usableLen = Math.max(side - 2 * head, 0);
      usableWid = Math.max(side - 2 * border, 0);
      warnings.push('field dimensions not given: headland/border estimated assuming a square field');
    }
  } else {
    throw new RangeError('give field_length and field_width, or gross_area');
  }

  let afterBorders = usableLen != null && usableWid != null ? usableLen * usableWid : gross;
  const borderAllowance = gross - afterBorders;

  let bedUtil: number | null = null;
  let plantedWid = usableWid;
  if (input.bed_width != null && input.path_width != null) {
    const bw = lengthToM(input.bed_width, u);
    const pw = lengthToM(input.path_width, u);
    if (bw <= 0 || pw < 0) throw new RangeError('bed_width must be > 0 and path_width >= 0');
    bedUtil = bw / (bw + pw);
    if (usableWid != null) {
      const beds = Math.floor((usableWid + pw) / (bw + pw));
      plantedWid = beds * bw;
      bedUtil = usableWid > 0 ? plantedWid / usableWid : 0;
    }
    if (rs > bw) warnings.push('row spacing is wider than the bed: only one row per bed fits');
  }

  let usable = (bedUtil != null ? afterBorders * bedUtil : afterBorders) - unusable;
  if (usable < 0) { usable = 0; warnings.push('allowances exceed the field area: no usable area'); }

  const cell = arrangement === 'triangular' ? (Math.sqrt(3) / 2) * ps * ps : rs * ps;
  const effectiveRow = arrangement === 'triangular' ? (Math.sqrt(3) / 2) * ps : rs;
  const density = 1 / cell;
  const theoretical = Math.floor(usable * density);

  let rows: number | null = null, perRow: number | null = null, discrete: number | null = null;
  if (usableLen != null && plantedWid != null && !input.unusable_area) {
    if (input.bed_width != null && input.path_width != null) {
      const bw = lengthToM(input.bed_width, u), pw = lengthToM(input.path_width, u);
      const beds = Math.floor(((usableWid as number) + pw) / (bw + pw));
      const rowsPerBed = Math.max(1, Math.floor(bw / effectiveRow));
      rows = beds * rowsPerBed;
    } else {
      rows = Math.floor(plantedWid / effectiveRow);
    }
    perRow = Math.floor(usableLen / ps);
    discrete = rows * perRow;
    if (arrangement === 'triangular' && rows > 1) {
      // Alternate rows are offset by s/2, so every second row may lose one plant.
      const offsetRows = Math.floor(rows / 2);
      const offsetFits = Math.floor((usableLen - ps / 2) / ps);
      discrete = (rows - offsetRows) * perRow + offsetRows * offsetFits;
    }
  } else if (input.unusable_area) {
    warnings.push('discrete row count not computed because unusable_area has no defined shape');
  }

  const seedsPerHill = input.seeds_per_hill || 1;
  const germ = (input.germination_pct != null ? input.germination_pct : 100) / 100;
  const est = (input.field_establishment_pct != null ? input.field_establishment_pct : 100) / 100;
  if (germ <= 0 || germ > 1 || est <= 0 || est > 1) throw new RangeError('germination and establishment must be in (0, 100]');
  const plants = discrete != null ? discrete : theoretical;
  const seeds = Math.ceil((plants * seedsPerHill) / (germ * est));
  const seedKg = input.seed_weight_g_per_1000 != null ? round((seeds * input.seed_weight_g_per_1000) / 1000 / 1000, 3) : null;

  return {
    gross_area: areaSummary(gross),
    usable_area: areaSummary(usable),
    border_allowance_m2: round(borderAllowance, 2),
    bed_utilization_pct: bedUtil != null ? round(bedUtil * 100, 2) : null,
    density_plants_per_m2: round(density, 4),
    density_plants_per_ha: Math.round(density * 10000),
    population_theoretical: theoretical,
    population_discrete: discrete,
    rows,
    plants_per_row: perRow,
    seeds_required: seeds,
    seed_kg: seedKg,
    formula: arrangement === 'triangular'
      ? 'population = usable_area / (0.866 × spacing²)'
      : 'population = usable_area / (row_spacing × plant_spacing)',
    warnings,
  };
}

function num(v: any, name: string): number {
  const n = Number(v);
  if (!isFinite(n)) throw new RangeError(`${name} must be a number`);
  return n;
}
