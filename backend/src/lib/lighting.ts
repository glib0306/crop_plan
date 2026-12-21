/**
 * Grow-light summary (FR-013 lighting zones, FR-016 lighting).
 *  - Electrical load: sum of fixture power (W); energy kWh/day = Σ W × photoperiod / 1000.
 *  - DLI (daily light integral, mol/m²/day) = PPFD (µmol/m²/s) × photoperiod (h) × 3600 / 10⁶.
 *    PPFD is the fixture's specified or measured PPFD at the canopy for the area it lights, so
 *    fixtures over the same area are averaged, not added (adding would double count overlap).
 *  - Lighting power density (W/m²) when the lit area is known.
 * Guide DLI ranges: leafy greens ~12-17, fruiting crops ~20-30 mol/m²/day.
 */
export interface LightGroup {
  label: string;
  area_m2: number | null;
  fixtures: { power_w: number; ppfd: number | null; photoperiod_h: number }[];
}

const r = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function dli(ppfd: number, hours: number) {
  return (ppfd * hours * 3600) / 1e6;
}

export function lightingSummary(groups: LightGroup[]) {
  const out = groups.map((g) => {
    const w = g.fixtures.reduce((s, f) => s + f.power_w, 0);
    const kwh = g.fixtures.reduce((s, f) => s + (f.power_w * f.photoperiod_h) / 1000, 0);
    const withPpfd = g.fixtures.filter((f) => f.ppfd != null);
    const ppfd = withPpfd.length ? withPpfd.reduce((s, f) => s + f.ppfd!, 0) / withPpfd.length : null;
    const hours = g.fixtures.length ? Math.max(...g.fixtures.map((f) => f.photoperiod_h)) : 0;
    const d = ppfd != null ? dli(ppfd, hours) : null;
    return {
      group: g.label, fixtures: g.fixtures.length, power_w: r(w, 1), kwh_per_day: r(kwh, 3), ppfd_umol_m2_s: ppfd != null ? r(ppfd, 1) : null,
      photoperiod_h: hours, dli_mol_m2_day: d != null ? r(d, 2) : null,
      power_density_w_m2: g.area_m2 ? r(w / g.area_m2, 1) : null,
      note: d == null ? 'no PPFD entered' : d < 12 ? 'below ~12 mol/m²/day: low for most crops' : d > 30 ? 'above ~30 mol/m²/day: more than most crops use' : null,
    };
  });
  const totalW = out.reduce((s, g) => s + g.power_w, 0);
  const totalKwh = out.reduce((s, g) => s + g.kwh_per_day, 0);
  return {
    groups: out,
    totals: { fixtures: out.reduce((s, g) => s + g.fixtures, 0), power_kw: r(totalW / 1000, 3), kwh_per_day: r(totalKwh, 2), kwh_per_year: r(totalKwh * 365, 0) },
    method: 'DLI = PPFD × photoperiod × 3600 / 10⁶ (PPFD averaged over fixtures lighting the same area); energy = Σ power × hours',
  };
}
