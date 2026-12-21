/**
 * FR-011 Crop rotation conflict detection and suitability scoring.
 *
 * Rules (each finding is explainable):
 *  R1 same crop in consecutive seasons                               -> error
 *  R2 same family returns with fewer than `family_gap_seasons`
 *     other seasons in between                                       -> error
 *  R3 shared soil-borne disease returns within its survival period   -> warning
 *  R4 no legume / nitrogen fixer anywhere in the cycle               -> warning
 *  R5 three or more consecutive seasons of the same crop category    -> warning
 *
 * By default the rotation is cyclic: after the last season it starts again,
 * so the last season is also checked against the first ones.
 */
export interface RotationCrop {
  code: string;
  name: string;
  family: string;
  category: string;
  n_fixer: boolean;
  /** minimum number of other seasons required between two crops of this family */
  family_gap_seasons: number;
  soil_borne_diseases?: { name: string; survival_years: number }[];
}

export interface RotationSeason {
  sequence_no: number;
  season_name?: string;
  crop: RotationCrop | null; // null = fallow
}

export interface RotationFinding {
  rule: string;
  severity: 'error' | 'warning' | 'info';
  seasons: number[];
  message: string;
}

export interface RotationResult {
  valid: boolean;
  score: number;
  families: number;
  findings: RotationFinding[];
}

export function validateRotation(seasons: RotationSeason[], seasonsPerYear = 1, cyclic = true): RotationResult {
  const n = seasons.length;
  if (n === 0) return { valid: false, score: 0, families: 0, findings: [{ rule: 'R0', severity: 'error', seasons: [], message: 'Rotation has no seasons.' }] };
  const findings: RotationFinding[] = [];
  const keys = new Set<string>();
  const add = (f: RotationFinding) => {
    const k = f.rule + ':' + f.seasons.slice().sort((a, b) => a - b).join(',');
    if (!keys.has(k)) { keys.add(k); findings.push(f); }
  };
  const at = (i: number) => seasons[((i % n) + n) % n];

  if (cyclic && n === 1 && seasons[0].crop) {
    add({ rule: 'R1', severity: 'error', seasons: [seasons[0].sequence_no], message: `${seasons[0].crop.name} is grown every season (continuous monoculture).` });
  }

  for (let i = 0; i < n; i++) {
    const cur = at(i).crop;
    if (!cur) continue;
    for (let back = 1; back < n; back++) {
      const j = i - back;
      if (j < 0 && !cyclic) break;
      const prevSeason = at(j);
      const prev = prevSeason.crop;
      if (!prev) continue;
      const pair = [prevSeason.sequence_no, at(i).sequence_no];
      if (back === 1 && prev.code === cur.code) {
        add({ rule: 'R1', severity: 'error', seasons: pair, message: `${cur.name} follows itself; repeated cropping builds up pests and diseases.` });
      } else if (prev.family === cur.family && back - 1 < cur.family_gap_seasons) {
        add({ rule: 'R2', severity: 'error', seasons: pair,
          message: `${cur.name} and ${prev.name} are both ${cur.family} with ${back - 1} season(s) between them; at least ${cur.family_gap_seasons} required.` });
      }
      for (const d of cur.soil_borne_diseases || []) {
        if ((prev.soil_borne_diseases || []).some((x) => x.name === d.name) && back / seasonsPerYear < d.survival_years) {
          add({ rule: 'R3', severity: 'warning', seasons: pair,
            message: `${d.name} survives about ${d.survival_years} year(s) in soil; ${prev.name} and ${cur.name} are only ${Math.round((back / seasonsPerYear) * 10) / 10} year(s) apart.` });
        }
      }
    }
  }

  const crops = seasons.map((s) => s.crop).filter((c): c is RotationCrop => !!c);
  if (crops.length >= 2 && !crops.some((c) => c.n_fixer)) {
    add({ rule: 'R4', severity: 'warning', seasons: [], message: 'No legume or nitrogen-fixing crop in the rotation; budget extra nitrogen or add a legume.' });
  }
  let run = 1;
  for (let i = 1; i < n; i++) {
    const a = at(i - 1).crop, b = at(i).crop;
    run = a && b && a.category === b.category ? run + 1 : 1;
    if (b && run >= 3) {
      add({ rule: 'R5', severity: 'warning', seasons: [at(i - 2).sequence_no, at(i - 1).sequence_no, at(i).sequence_no],
        message: `Three consecutive ${b.category} crops; alternate crop types to break pest cycles and balance nutrient demand.` });
    }
  }
  const fallow = seasons.filter((s) => !s.crop).map((s) => s.sequence_no);
  if (fallow.length) add({ rule: 'I1', severity: 'info', seasons: fallow, message: 'Fallow season(s) included.' });

  const errors = findings.filter((f) => f.severity === 'error').length;
  const warns = findings.filter((f) => f.severity === 'warning').length;
  const families = new Set(crops.map((c) => c.family)).size;
  const score = Math.max(0, Math.min(100, 85 - errors * 30 - warns * 10 + Math.min(15, Math.max(0, families - 1) * 5)));
  return { valid: errors === 0, score, families, findings };
}
