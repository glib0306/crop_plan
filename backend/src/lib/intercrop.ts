/**
 * FR-012 / FR-028 Intercropping evaluation (rule-based scoring, SRS 9.2).
 *
 * Each factor scores 0-100 (100 = no competition / fully complementary) and
 * carries a plain-language explanation. The overall score is a weighted mean.
 * A listed antagonistic relationship caps the overall result at 40 and a shared
 * family adds a pest/disease penalty. The weights are a documented heuristic;
 * calibrate them against local trial data (e.g. land equivalent ratio) before
 * relying on them.
 */
export interface IntercropCrop {
  code: string;
  name: string;
  family: string;
  days: number;
  root_depth_m: number;
  height_m: number;
  shade_tolerance: 'low' | 'medium' | 'high';
  water_need: 'low' | 'medium' | 'high';
  light_need?: 'full_sun' | 'partial' | 'shade';
  n_fixer: boolean;
}

export interface Compat { score: number; relationship: string; reason?: string }

export const WEIGHTS: Record<string, number> = {
  light: 0.2, root: 0.15, water: 0.15, nutrient: 0.15, duration: 0.1, harvest_timing: 0.05,
  compatibility: 0.1, pest_disease: 0.05, operational: 0.05,
};

const LEVEL = { low: 1, medium: 2, high: 3 } as const;

export function evaluatePair(a: IntercropCrop, b: IntercropCrop, compat: Compat | null, systemType = 'row') {
  const f: Record<string, { score: number; explanation: string }> = {};
  const [tall, short] = a.height_m >= b.height_m ? [a, b] : [b, a];
  const ratio = short.height_m / Math.max(tall.height_m, 0.01);
  const shadeTol = LEVEL[short.shade_tolerance];
  const lightScore = ratio > 0.7 ? 75 : shadeTol === 3 ? 85 : shadeTol === 2 ? 60 : 35;
  f.light = { score: lightScore, explanation: ratio > 0.7
    ? 'Similar heights: little shading, but both compete for the same light layer.'
    : `${tall.name} will shade ${short.name}; ${short.name} has ${short.shade_tolerance} shade tolerance.` };

  const depthDiff = Math.abs(a.root_depth_m - b.root_depth_m);
  f.root = { score: clamp(40 + depthDiff * 60), explanation: depthDiff >= 0.4
    ? `Roots explore different soil layers (${a.root_depth_m} m vs ${b.root_depth_m} m).`
    : 'Similar rooting depth: direct root competition.' };

  const w = LEVEL[a.water_need] + LEVEL[b.water_need];
  f.water = { score: clamp(110 - w * 15), explanation: `Combined water demand is ${a.water_need} + ${b.water_need}.` };

  const fixers = (a.n_fixer ? 1 : 0) + (b.n_fixer ? 1 : 0);
  f.nutrient = { score: fixers === 1 ? 85 : fixers === 2 ? 65 : 50, explanation: fixers === 1
    ? 'One partner fixes nitrogen, reducing competition for N.'
    : fixers === 2 ? 'Both fix nitrogen; similar P and K demand.' : 'Neither fixes nitrogen: both draw on soil N.' };

  const dd = Math.abs(a.days - b.days) / Math.max(a.days, b.days);
  f.duration = { score: clamp(50 + dd * 100), explanation: dd > 0.25
    ? 'Different crop durations: peak demand happens at different times (temporal niche separation).'
    : 'Similar durations: peak resource demand coincides.' };
  f.harvest_timing = { score: dd > 0.25 || systemType === 'relay' ? 80 : 55, explanation: dd > 0.25
    ? 'Harvests are staggered; check that the first harvest does not damage the remaining crop.'
    : 'Harvests coincide; needs selective harvesting or a strip layout.' };

  f.compatibility = compat
    ? { score: clamp(50 + compat.score / 2), explanation: `${compat.relationship}: ${compat.reason || 'recorded relationship'}` }
    : { score: 50, explanation: 'No recorded relationship for this pair (unknown, scored neutral).' };

  f.pest_disease = a.family === b.family
    ? { score: 20, explanation: `Same family (${a.family}): shared pests and diseases are likely.` }
    : { score: 80, explanation: 'Different botanical families: fewer shared pests and diseases.' };

  const opDiff = a.height_m > 2 || b.height_m > 2;
  f.operational = { score: systemType === 'strip' || systemType === 'alley' ? 85 : opDiff ? 50 : 70,
    explanation: systemType === 'strip' || systemType === 'alley'
      ? 'Strip/alley layout lets each crop be managed with its own equipment.'
      : 'Mixed rows complicate mechanised operations; plan for manual or adapted equipment.' };

  let overall = Object.keys(WEIGHTS).reduce((s, k) => s + WEIGHTS[k] * f[k].score, 0);
  const notes: string[] = [];
  if (compat && compat.relationship === 'antagonistic') { overall = Math.min(overall, 40); notes.push('Capped at 40: recorded antagonistic relationship.'); }
  if (!compat) notes.push('No compatibility record: result depends on generic traits only (higher uncertainty).');
  overall = Math.round(overall);
  return {
    crops: [a.code, b.code],
    overall_score: overall,
    rating: overall >= 70 ? 'good' : overall >= 55 ? 'fair' : 'poor',
    factors: f,
    notes,
    method: 'rule_based_scoring v1 (weights: ' + Object.keys(WEIGHTS).map((k) => `${k} ${WEIGHTS[k]}`).join(', ') + ')',
  };
}

const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
