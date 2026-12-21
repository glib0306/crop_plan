/**
 * Nutrient management (FR-014) and distribution (FR-016) for a hydroponic system, vertical
 * farm or aquaponic system. The recipe is calculated live with the same solver the API uses;
 * saving stores a draft that a person with approve permission must approve.
 */
import { Alert, Box, Button, Card, CardContent, Chip, Collapse, MenuItem, TextField, Typography } from '@mui/material';
import React, { useEffect, useMemo, useState } from 'react';
import { MACROS, MICROS, PRESETS, RecipeOptions, solveRecipe, Targets, WaterAnalysis } from '../../shared/nutrientSolution';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DataTable, KeyValues } from './ui';

export type NutrientSubject = 'hydroponic_system' | 'vertical_facility' | 'aquaponic_system';
const MODULE: Record<NutrientSubject, string> = { hydroponic_system: 'hydroponics', vertical_facility: 'vertical', aquaponic_system: 'aquaponics' };
const WATER_KEYS = ['Ca', 'Mg', 'K', 'N', 'S', 'Na', 'Cl', 'HCO3', 'Fe', 'B'];
const AQUA_SUPPLEMENT: Targets = { K: 40, Ca: 40, Fe: 2 };

const numOr = (v: any) => (v === '' || v == null ? undefined : Number(v));

export default function NutrientSolutionPanel({ subjectType, subject }: { subjectType: NutrientSubject; subject: any }) {
  const { can } = useAuth();
  const mod = MODULE[subjectType];
  const [preset, setPreset] = useState<string>(subjectType === 'aquaponic_system' ? 'custom' : 'hoagland2_half');
  const [targets, setTargets] = useState<Targets>(subjectType === 'aquaponic_system' ? AQUA_SUPPLEMENT : PRESETS[2].targets);
  const [water, setWater] = useState<WaterAnalysis>({});
  const [opts, setOpts] = useState<RecipeOptions>({ concentration_factor: 100, stock_tank_l: 100, reservoir_l: subject.reservoir_volume_l ? Number(subject.reservoir_volume_l) : undefined });
  const [showWater, setShowWater] = useState(false);
  const [meta, setMeta] = useState<any>({ name: '', growth_stage: '' });
  const [saved, setSaved] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const q = `subject_type=${subjectType}&subject_id=${subject.id}`;
  const load = () => api(`/nutrient-solutions?${q}`).then(setSaved).catch((e) => setError(errorText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setError(null); setMsg(null); load(); }, [subjectType, subject.id]);

  const result = useMemo(() => {
    try { return { ok: solveRecipe(targets, water, opts) }; } catch (e: any) { return { err: e.message as string }; }
  }, [targets, water, opts]);
  const res = 'ok' in result ? result.ok : null;

  const choosePreset = (code: string) => {
    setPreset(code);
    const p = PRESETS.find((x) => x.code === code);
    if (p) setTargets(p.targets);
  };
  const save = async () => {
    setError(null); setMsg(null);
    try {
      await api('/nutrient-solutions', { body: { subject_type: subjectType, subject_id: subject.id, name: meta.name, growth_stage: meta.growth_stage || undefined, notes: meta.notes || undefined,
        preset: preset !== 'custom' ? preset : undefined, targets, source_water: water, options: opts } });
      setMsg('Saved as a draft recipe. It is used for planning only after approval.');
      load();
    } catch (e) { setError(errorText(e)); }
  };
  const setStatus = async (s: any, status: string) => {
    if (status === 'approved' && !window.confirm(`Approve "${s.name}"? The currently approved recipe of this system will be archived.`)) return;
    try { await api(`/nutrient-solutions/${s.id}/status`, { method: 'PUT', body: { status } }); load(); } catch (e) { setError(errorText(e)); }
  };
  const del = async (s: any) => {
    if (!window.confirm(`Delete draft "${s.name}"?`)) return;
    try { await api(`/nutrient-solutions/${s.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); }
  };
  const open = (s: any) => { setTargets(s.targets); setWater(s.source_water || {}); setOpts({ ...opts, ...(s.options || {}) }); setPreset(s.preset || 'custom'); setMeta({ name: `${s.name} (copy)`, growth_stage: s.growth_stage || '' }); };
  const printSheet = (s: any) => {
    const w = window.open('', '_blank');
    if (!w) return;
    const esc = (t: any) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
    const rr = s.result;
    const rows = (t: string) => rr.lines.filter((l: any) => l.tank === t).map((l: any) => `<tr><td>${esc(l.name)}</td><td>${esc(l.formula)}</td><td style="text-align:right">${l.kg_per_tank}</td><td style="text-align:right">${l.g_per_1000l}</td></tr>`).join('');
    w.document.write(`<!doctype html><title>${esc(s.name)}</title><style>body{font-family:sans-serif;margin:16px}table{border-collapse:collapse;margin-bottom:12px}td,th{border:1px solid #999;padding:4px 8px}</style>
      <h2>Mixing sheet: ${esc(s.name)}</h2><p>${esc(subject.name)} · status ${esc(s.status)}${s.approved_by_user ? ` (approved by ${esc(s.approved_by_user)})` : ''} · stock ${s.options.concentration_factor || 100}× · tanks of ${s.options.stock_tank_l || 100} L · estimated EC ${rr.ec_estimate_ms_cm} mS/cm</p>
      ${rr.acid ? `<p><b>Acid:</b> ${esc(rr.acid.name)} ${rr.acid.ml_per_1000l} mL per 1000 L of water. ${esc(rr.acid.note)}</p>` : ''}
      <h3>Tank A</h3><table><tr><th>Salt</th><th>Formula</th><th>kg per tank</th><th>g per 1000 L final</th></tr>${rows('A')}</table>
      <h3>Tank B</h3><table><tr><th>Salt</th><th>Formula</th><th>kg per tank</th><th>g per 1000 L final</th></tr>${rows('B')}</table>
      <p>Fill each tank about two-thirds with water, dissolve salts one at a time, then make up to volume. Never mix tank A and B concentrates. Check EC and pH of the final solution with a meter.</p>
      <script>window.onload=function(){window.print()}<\/script>`);
    w.document.close();
  };

  const tgtEc = subject.target_ec_min != null ? `${Number(subject.target_ec_min)}–${Number(subject.target_ec_max)} mS/cm` : null;
  const ecOff = res && subject.target_ec_min != null && (res.ec_estimate_ms_cm < Number(subject.target_ec_min) || res.ec_estimate_ms_cm > Number(subject.target_ec_max));
  const nf = (label: string, v: any, set: (n: number | undefined) => void, w = 92) => (
    <TextField size="small" type="number" label={label} value={v ?? ''} inputProps={{ step: 'any', min: 0 }} sx={{ width: w }} onChange={(e) => set(numOr(e.target.value))} />
  );

  return (
    <Card variant="outlined" sx={{ mt: 2 }}><CardContent sx={{ display: 'grid', gap: 1.2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Nutrient solution: {subject.name}</Typography>
      <Typography variant="body2" color="text.secondary">
        {subjectType === 'aquaponic_system'
          ? 'In aquaponics the fish feed supplies most nutrients; use this for supplements (usually K, Ca and chelated Fe) and check nitrate with water-quality readings.'
          : 'Targets in mg/L of each element. The recipe is calculated from single salts; adjust to your water analysis and confirm with EC and pH readings.'}
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {msg && <Alert severity="success">{msg}</Alert>}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField select size="small" label="Starting recipe" value={preset} onChange={(e) => choosePreset(e.target.value)} sx={{ minWidth: 300 }}>
          <MenuItem value="custom">Custom</MenuItem>{PRESETS.map((p) => <MenuItem key={p.code} value={p.code}>{p.name}</MenuItem>)}</TextField>
        {PRESETS.find((p) => p.code === preset) && <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 520 }}>{PRESETS.find((p) => p.code === preset)!.source}</Typography>}
      </Box>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        {[...MACROS, ...MICROS].map((el) => <React.Fragment key={el}>{nf(`${el} mg/L`, targets[el], (n) => { setPreset('custom'); setTargets({ ...targets, [el]: n }); }, 90)}</React.Fragment>)}
      </Box>
      <Button size="small" sx={{ justifySelf: 'start' }} onClick={() => setShowWater(!showWater)}>{showWater ? 'Hide' : 'Enter'} source water analysis{Object.keys(water).length ? ` (${Object.keys(water).length} values)` : ''}</Button>
      <Collapse in={showWater}><Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        {WATER_KEYS.map((k) => <React.Fragment key={k}>{nf(`${k} mg/L`, (water as any)[k], (n) => setWater({ ...water, [k]: n }), 90)}</React.Fragment>)}
        <TextField select size="small" label="Acid for bicarbonate" value={opts.acid || 'nitric'} sx={{ width: 170 }} onChange={(e) => setOpts({ ...opts, acid: e.target.value as any })}>
          <MenuItem value="nitric">nitric 38%</MenuItem><MenuItem value="phosphoric">phosphoric 75%</MenuItem><MenuItem value="none">none</MenuItem></TextField>
      </Box></Collapse>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        {nf('Stock strength ×', opts.concentration_factor, (n) => setOpts({ ...opts, concentration_factor: n }), 130)}
        {nf('Stock tank L', opts.stock_tank_l, (n) => setOpts({ ...opts, stock_tank_l: n }), 120)}
        {nf('Reservoir L', opts.reservoir_l, (n) => setOpts({ ...opts, reservoir_l: n }), 120)}
      </Box>

      {'err' in result && <Alert severity="error">{result.err}</Alert>}
      {res && <>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Chip color={ecOff ? 'warning' : 'success'} label={`Estimated EC ${res.ec_estimate_ms_cm} mS/cm${tgtEc ? ` (target ${tgtEc})` : ''}`} />
          <Chip label={`NH4 ${res.nh4_share_pct}% of N`} />
          <Chip label={`ion balance ${res.ion_balance_pct}%`} />
        </Box>
        {res.acid && <Alert severity="info" sx={{ py: 0 }}>{res.acid.name}: {res.acid.ml_per_1000l} mL per 1000 L{res.acid.ml_reservoir != null ? ` (${res.acid.ml_reservoir} mL for the reservoir)` : ''}. {res.acid.note}</Alert>}
        <DataTable rows={res.lines} cols={[{ key: 'tank', label: 'Tank' }, { key: 'name', label: 'Salt' }, { key: 'formula', label: 'Formula' },
          { key: 'g_per_1000l', label: 'g / 1000 L', align: 'right' }, { key: 'kg_per_tank', label: 'kg per stock tank', align: 'right' },
          { key: 'g_reservoir', label: 'g for reservoir', align: 'right', render: (l) => l.g_reservoir ?? '–' },
          { key: 'stock_g_l', label: 'stock g/L', align: 'right', render: (l) => <span title={l.solubility_g_l ? `solubility ≈ ${l.solubility_g_l} g/L` : ''}>{l.stock_g_l}</span> }]} />
        <KeyValues data={Object.fromEntries([...MACROS, ...MICROS].filter((el) => (res.targets[el] || 0) > 0 || (res.supplied[el] || 0) > 0.01)
          .map((el) => [`${el} mg/L`, `${res.supplied[el]} of ${res.targets[el] || 0}${res.deviation[el] != null ? ` (${res.deviation[el]! > 0 ? '+' : ''}${res.deviation[el]}%)` : ''}`]))} />
        {res.warnings.map((w) => <Alert key={w} severity="warning" sx={{ py: 0 }}>{w}</Alert>)}
        {ecOff && <Alert severity="warning" sx={{ py: 0 }}>The estimated EC is outside this system's target range; scale the targets up or down.</Alert>}
        <Typography variant="caption" color="text.secondary">{res.method}</Typography>
      </>}
      {can(`${mod}.create`) && res && <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField size="small" label="Recipe name" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
        <TextField size="small" label="Growth stage" placeholder="e.g. vegetative" value={meta.growth_stage} onChange={(e) => setMeta({ ...meta, growth_stage: e.target.value })} />
        <Button variant="contained" disabled={!meta.name} onClick={save}>Save draft recipe</Button>
      </Box>}

      <Typography variant="subtitle2" sx={{ mt: 1 }}>Saved recipes</Typography>
      <DataTable rows={saved} empty="No recipes saved yet." onRowClick={open}
        cols={[{ key: 'name', label: 'Recipe' }, { key: 'growth_stage', label: 'Stage' },
          { key: 'status', label: 'Status', render: (s) => <Chip size="small" label={s.status} color={s.status === 'approved' ? 'success' : s.status === 'draft' ? 'default' : undefined} variant={s.status === 'archived' ? 'outlined' : 'filled'} /> },
          { key: 'ec_estimate_ms_cm', label: 'EC est.', align: 'right' }, { key: 'approved_by_user', label: 'Approved by' },
          { key: '_a', label: '', align: 'right', render: (s) => <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
            <Button size="small" onClick={() => printSheet(s)}>Mixing sheet</Button>
            {s.status === 'draft' && can(`${mod}.approve`) && <Button size="small" color="success" onClick={() => setStatus(s, 'approved')}>Approve</Button>}
            {s.status !== 'archived' && can(`${mod}.edit`) && <Button size="small" onClick={() => setStatus(s, 'archived')}>Archive</Button>}
            {s.status === 'draft' && can(`${mod}.delete`) && <Button size="small" color="error" onClick={() => del(s)}>Delete</Button>}
          </Box> }]} />
      <Typography variant="caption" color="text.secondary">Click a recipe to load it into the calculator as a new draft. Approved recipes are never changed; approving another archives the previous one.</Typography>

      {subjectType === 'vertical_facility' && <VerticalDistribution facility={subject} solutions={saved} />}
      {subjectType === 'hydroponic_system' && <HydroReservoir system={subject} solutions={saved} />}
    </CardContent></Card>
  );
}

function SolutionPick({ solutions, value, onChange }: { solutions: any[]; value: any; onChange: (v: any) => void }) {
  return (
    <TextField select size="small" label="Recipe for nutrient use" value={value || ''} onChange={(e) => onChange(e.target.value || undefined)} sx={{ minWidth: 220 }}>
      <MenuItem value="">(none)</MenuItem>{solutions.filter((s) => s.status !== 'archived').map((s) => <MenuItem key={s.id} value={s.id}>{s.name} ({s.status})</MenuItem>)}</TextField>
  );
}

function VerticalDistribution({ facility, solutions }: { facility: any; solutions: any[] }) {
  const [p, setP] = useState<any>({ uptake_l_m2_day: 3, events_per_day: 6, event_min: 10, supply_head_m: 10, emitter_exponent: 0.5, runoff_pct: 20 });
  const [out, setOut] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setErr(null);
    const qs = Object.entries(p).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
    try { setOut(await api(`/nutrient-solutions/distribution/vertical/${facility.id}?${qs}`)); } catch (e) { setErr(errorText(e)); setOut(null); }
  };
  const f = (k: string, label: string, w = 130) => <TextField size="small" type="number" label={label} value={p[k] ?? ''} sx={{ width: w }} onChange={(e) => setP({ ...p, [k]: numOr(e.target.value) })} />;
  return (
    <Box sx={{ mt: 2, display: 'grid', gap: 1 }}>
      <Typography variant="subtitle2">Nutrient distribution across racks and shelves</Typography>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        {f('uptake_l_m2_day', 'Uptake L/m²/day')}{f('events_per_day', 'Events / day', 110)}{f('event_min', 'Event min', 100)}
        {f('supply_head_m', 'Riser head at floor m', 170)}{f('runoff_pct', 'Runoff %', 100)}{f('reservoir_l', 'Reservoir L', 120)}
        <TextField select size="small" label="Emitters" value={p.emitter_exponent} sx={{ width: 220 }} onChange={(e) => setP({ ...p, emitter_exponent: Number(e.target.value) })}>
          <MenuItem value={0.5}>non-compensating (x = 0.5)</MenuItem><MenuItem value={0}>pressure-compensating (x ≈ 0)</MenuItem></TextField>
        <SolutionPick solutions={solutions} value={p.solution_id} onChange={(v) => setP({ ...p, solution_id: v })} />
        <Button variant="outlined" onClick={run}>Calculate</Button>
      </Box>
      {err && <Alert severity="error">{err}</Alert>}
      {out && <>
        {out.totals && <KeyValues data={{ ...out.totals, salts_per_day_g: undefined }} />}
        {out.totals && out.totals.salts_per_day_g.length > 0 && <Typography variant="body2">Salts per day: {out.totals.salts_per_day_g.map((s: any) => `${s.name} ${s.g} g`).join(' · ')}</Typography>}
        {out.warnings.map((w: string) => <Alert key={w} severity="warning" sx={{ py: 0 }}>{w}</Alert>)}
        <DataTable rows={out.racks} cols={[{ key: 'rack', label: 'Rack' }, { key: 'shelves', label: 'Shelves', align: 'right' }, { key: 'supply_l_day', label: 'Supply L/day', align: 'right' }, { key: 'flow_l_min', label: 'Flow L/min', align: 'right' }]} />
        <DataTable rows={out.shelves} cols={[{ key: 'rack', label: 'Rack' }, { key: 'level', label: 'Level', align: 'right' }, { key: 'crop', label: 'Crop' }, { key: 'height_m', label: 'Height m', align: 'right' },
          { key: 'uptake_l_day', label: 'Uptake L/day', align: 'right' }, { key: 'per_event_l', label: 'L / event', align: 'right' }, { key: 'design_flow_l_min', label: 'L/min', align: 'right' },
          { key: 'head_m', label: 'Head m', align: 'right' }, { key: 'delivered_pct', label: 'Delivered %', align: 'right', render: (s) => <span style={{ color: s.delivered_pct < 90 || s.delivered_pct > 110 ? '#C62828' : undefined }}>{s.delivered_pct}</span> }]} />
        <Typography variant="caption" color="text.secondary">{out.method} {out.assumptions}</Typography>
      </>}
    </Box>
  );
}

function HydroReservoir({ system, solutions }: { system: any; solutions: any[] }) {
  const [p, setP] = useState<any>({ uptake_l_plant_day: 0.2 });
  const [out, setOut] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setErr(null);
    const qs = Object.entries(p).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
    try { setOut(await api(`/nutrient-solutions/reservoir/hydroponic/${system.id}?${qs}`)); } catch (e) { setErr(errorText(e)); setOut(null); }
  };
  return (
    <Box sx={{ mt: 2, display: 'grid', gap: 1 }}>
      <Typography variant="subtitle2">Reservoir and circulation</Typography>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <TextField size="small" type="number" label="Uptake L/plant/day" value={p.uptake_l_plant_day ?? ''} sx={{ width: 160 }} onChange={(e) => setP({ ...p, uptake_l_plant_day: numOr(e.target.value) })} />
        <SolutionPick solutions={solutions} value={p.solution_id} onChange={(v) => setP({ ...p, solution_id: v })} />
        <Button variant="outlined" onClick={run}>Calculate</Button>
      </Box>
      {err && <Alert severity="error">{err}</Alert>}
      {out && <>
        <KeyValues data={{ ...out, warnings: undefined, method: undefined, salts_per_day_g: undefined }} />
        {out.salts_per_day_g.length > 0 && <Typography variant="body2">Salts per day: {out.salts_per_day_g.map((s: any) => `${s.name} ${s.g} g`).join(' · ')}</Typography>}
        {out.warnings.map((w: string) => <Alert key={w} severity="warning" sx={{ py: 0 }}>{w}</Alert>)}
        <Typography variant="caption" color="text.secondary">{out.method}</Typography>
      </>}
    </Box>
  );
}
