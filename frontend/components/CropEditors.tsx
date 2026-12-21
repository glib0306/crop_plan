/** Crop master-data editing (FR-008). The server re-validates everything, including min <= optimum <= max ordering. */
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, TextField, Typography } from '@mui/material';
import React, { useEffect, useRef, useState } from 'react';
import { api, errorText } from '../lib/api';
import { ErrorNote, NumField } from './ui';

const CATS = ['cereal', 'legume', 'vegetable', 'fruit', 'tree', 'root_tuber', 'oilseed', 'fibre', 'forage', 'herb', 'flower', 'other'];
const STAGES = ['initial', 'development', 'mid', 'late', 'other'];

function useSave(onDone: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>) => {
    setError(null); setBusy(true);
    try { await fn(); onDone(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return { error, busy, run };
}

export function NewCropDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: any) => void }) {
  const [families, setFamilies] = useState<any[]>([]);
  const [f, setF] = useState<any>({ category: 'vegetable', color_hex: '#7CB342' });
  const created = useRef<any>(null);
  const s = useSave(() => { onCreated(created.current); onClose(); });
  useEffect(() => { if (open) api('/crops/families').then(setFamilies).catch(() => undefined); }, [open]);
  const set = (k: string, v: any) => setF({ ...f, [k]: v === '' ? undefined : v });
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New crop (your organisation)</DialogTitle>
      <DialogContent sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, pt: '8px !important' }}>
        <TextField size="small" label="Code (A-Z, 0-9, _)" value={f.code || ''} onChange={(e) => set('code', e.target.value.toUpperCase())} />
        <TextField size="small" label="Common name" value={f.common_name || ''} onChange={(e) => set('common_name', e.target.value)} />
        <TextField size="small" label="Scientific name" value={f.scientific_name || ''} onChange={(e) => set('scientific_name', e.target.value)} />
        <TextField select size="small" label="Family" value={f.family_id || ''} onChange={(e) => set('family_id', Number(e.target.value))}>
          {families.map((x) => <MenuItem key={x.id} value={x.id}>{x.common_name || x.scientific_name}</MenuItem>)}</TextField>
        <TextField select size="small" label="Category" value={f.category} onChange={(e) => set('category', e.target.value)}>
          {CATS.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}</TextField>
        <NumField form={f} set={setF} k="growth_duration_days" label="Growth duration" unit="days" />
        <TextField size="small" type="color" label="Colour" value={f.color_hex} onChange={(e) => set('color_hex', e.target.value)} />
        <Box>
          <FormControlLabel control={<Checkbox checked={!!f.is_perennial} onChange={(e) => set('is_perennial', e.target.checked)} />} label="Perennial" />
          <FormControlLabel control={<Checkbox checked={!!f.is_nitrogen_fixer} onChange={(e) => set('is_nitrogen_fixer', e.target.checked)} />} label="N-fixer" />
        </Box>
        <Box sx={{ gridColumn: '1 / -1' }}><ErrorNote error={s.error} /></Box>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={s.busy} onClick={() => s.run(async () => { created.current = await api('/crops', { body: f }); })}>Create</Button></DialogActions>
    </Dialog>
  );
}

const REQ_ROWS: [string, string, string[]][] = [
  ['Temperature', '°C', ['temp_min_c', 'temp_opt_min_c', 'temp_opt_max_c', 'temp_max_c']],
  ['Soil pH', '', ['ph_min', 'ph_opt_min', 'ph_opt_max', 'ph_max']],
  ['Rainfall', 'mm/season', ['rain_min_mm', 'rain_opt_min_mm', 'rain_opt_max_mm', 'rain_max_mm']],
];

export function RequirementsDialog({ crop, open, onClose, onSaved }: { crop: any; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({});
  const s = useSave(() => { onSaved(); onClose(); });
  useEffect(() => {
    if (!open) return;
    const r = crop.requirements || {};
    const init: any = {};
    for (const [k, v] of Object.entries(r)) if (v != null && !['id', 'crop_id', 'created_at', 'updated_at', 'created_by'].includes(k)) init[k] = typeof v === 'string' && isFinite(Number(v)) && k !== 'soil_textures' ? Number(v) : v;
    init.frost_tolerant = !!Number(r.frost_tolerant);
    setF(init);
  }, [open, crop]);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Requirements – {crop.common_name}</DialogTitle>
      <DialogContent sx={{ display: 'grid', gap: 1.5, pt: '8px !important' }}>
        {REQ_ROWS.map(([label, unit, keys]) => (
          <Box key={label} sx={{ display: 'grid', gridTemplateColumns: '120px repeat(4, 1fr)', gap: 1, alignItems: 'center' }}>
            <Typography variant="body2">{label}{unit && ` (${unit})`}</Typography>
            {keys.map((k, i) => <NumField key={k} form={f} set={setF} k={k} label={['min', 'opt. from', 'opt. to', 'max'][i]} />)}
          </Box>
        ))}
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
          <NumField form={f} set={setF} k="n_kg_ha" label="N" unit="kg/ha" />
          <NumField form={f} set={setF} k="p2o5_kg_ha" label="P2O5" unit="kg/ha" />
          <NumField form={f} set={setF} k="k2o_kg_ha" label="K2O" unit="kg/ha" />
          <TextField select size="small" label="Water need" value={f.water_need || ''} onChange={(e) => setF({ ...f, water_need: e.target.value || undefined })}>
            {['low', 'medium', 'high'].map((x) => <MenuItem key={x} value={x}>{x}</MenuItem>)}</TextField>
          <TextField select size="small" label="Light need" value={f.light_need || ''} onChange={(e) => setF({ ...f, light_need: e.target.value || undefined })}>
            {['full_sun', 'partial', 'shade'].map((x) => <MenuItem key={x} value={x}>{x.replace('_', ' ')}</MenuItem>)}</TextField>
          <TextField size="small" label="Soil textures (comma separated)" value={f.soil_textures || ''} onChange={(e) => setF({ ...f, soil_textures: e.target.value || undefined })} />
        </Box>
        <FormControlLabel control={<Checkbox checked={!!f.frost_tolerant} onChange={(e) => setF({ ...f, frost_tolerant: e.target.checked })} />} label="Frost tolerant" />
        <ErrorNote error={s.error} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={s.busy} onClick={() => s.run(() => api(`/crops/${crop.id}/requirements`, { method: 'PUT', body: f }))}>Save</Button></DialogActions>
    </Dialog>
  );
}

export function StagesDialog({ crop, open, onClose, onSaved }: { crop: any; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const s = useSave(() => { onSaved(); onClose(); });
  useEffect(() => {
    if (open) setRows((crop.growth_stages || []).map((g: any) => ({ stage_name: g.stage_name, duration_days: Number(g.duration_days), kc: g.kc == null ? undefined : Number(g.kc) })));
  }, [open, crop]);
  const set = (i: number, v: any) => setRows(rows.map((r, j) => (j === i ? v : r)));
  const total = rows.reduce((a, r) => a + (Number(r.duration_days) || 0), 0);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Growth stages – {crop.common_name}</DialogTitle>
      <DialogContent sx={{ display: 'grid', gap: 1, pt: '8px !important' }}>
        <Typography variant="body2" color="text.secondary">FAO-56 stages in order. Kc is the crop coefficient used for irrigation (ETc = Kc × ET0).</Typography>
        {rows.map((r, i) => (
          <Box key={i} sx={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr auto', gap: 1 }}>
            <TextField select size="small" label="Stage" value={r.stage_name} onChange={(e) => set(i, { ...r, stage_name: e.target.value })}>
              {STAGES.map((x) => <MenuItem key={x} value={x}>{x}</MenuItem>)}</TextField>
            <NumField form={r} set={(v) => set(i, v)} k="duration_days" label="Days" />
            <NumField form={r} set={(v) => set(i, v)} k="kc" label="Kc" />
            <IconButton aria-label="remove stage" onClick={() => setRows(rows.filter((_, j) => j !== i))}><DeleteIcon /></IconButton>
          </Box>
        ))}
        <Box><Button startIcon={<AddIcon />} disabled={rows.length >= 12} onClick={() => setRows([...rows, { stage_name: STAGES[Math.min(rows.length, 3)], duration_days: 20 }])}>Add stage</Button></Box>
        <Typography variant="body2">Total season: {total} days{crop.growth_duration_days ? ` (crop duration ${crop.growth_duration_days} days)` : ''}</Typography>
        <ErrorNote error={s.error} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={s.busy || !rows.length} onClick={() => s.run(() => api(`/crops/${crop.id}/stages`, { method: 'PUT', body: { stages: rows } }))}>Save</Button></DialogActions>
    </Dialog>
  );
}

/** Small inline forms: spacing rule, companion pair, disease, pest. */
export function CropExtras({ crop, crops, canEdit, onSaved }: { crop: any; crops: any[]; canEdit: boolean; onSaved: () => void }) {
  const [sp, setSp] = useState<any>({ system: 'open_field', arrangement: 'rectangular' });
  const [cp, setCp] = useState<any>({ relationship: 'beneficial', score: 50 });
  const [dz, setDz] = useState<any>({ susceptibility: 'medium' });
  const [ps, setPs] = useState<any>({ susceptibility: 'medium' });
  const s = useSave(onSaved);
  if (!canEdit) return null;
  const sel = (form: any, set: (v: any) => void, k: string, label: string, options: string[]) => (
    <TextField select size="small" label={label} value={form[k] || ''} onChange={(e) => set({ ...form, [k]: e.target.value })}>
      {options.map((o) => <MenuItem key={o} value={o}>{o.replace(/_/g, ' ')}</MenuItem>)}</TextField>
  );
  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <ErrorNote error={s.error} />
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
        <Typography variant="subtitle2" sx={{ gridColumn: '1 / -1' }}>Spacing rule (replaces the rule of the same system)</Typography>
        {sel(sp, setSp, 'system', 'System', ['open_field', 'raised_bed', 'greenhouse', 'hydroponic', 'orchard', 'intensive'])}
        {sel(sp, setSp, 'arrangement', 'Arrangement', ['rectangular', 'square', 'triangular'])}
        <NumField form={sp} set={setSp} k="row_spacing_m" label="Row" unit="m" />
        <NumField form={sp} set={setSp} k="plant_spacing_m" label="Plant" unit="m" />
        <NumField form={sp} set={setSp} k="germination_pct" label="Germination" unit="%" />
        <NumField form={sp} set={setSp} k="seed_weight_g_per_1000" label="1000-seed weight" unit="g" />
        <Button variant="outlined" sx={{ gridColumn: '1 / -1' }} disabled={s.busy} onClick={() => s.run(() => api(`/crops/${crop.id}/spacing`, { method: 'PUT', body: sp }))}>Save spacing</Button>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
        <Typography variant="subtitle2" sx={{ gridColumn: '1 / -1' }}>Companion relationship</Typography>
        <TextField select size="small" label="With crop" value={cp.crop_b_id || ''} onChange={(e) => setCp({ ...cp, crop_b_id: Number(e.target.value) })}>
          {crops.filter((c) => c.id !== crop.id).map((c) => <MenuItem key={c.id} value={c.id}>{c.common_name}</MenuItem>)}</TextField>
        {sel(cp, setCp, 'relationship', 'Relationship', ['beneficial', 'neutral', 'antagonistic'])}
        <NumField form={cp} set={setCp} k="score" label="Score (−100…100)" />
        <TextField size="small" label="Reason / source" value={cp.reason || ''} onChange={(e) => setCp({ ...cp, reason: e.target.value || undefined })} />
        <Button variant="outlined" sx={{ gridColumn: '1 / -1' }} disabled={s.busy || !cp.crop_b_id}
          onClick={() => s.run(() => api('/crops/compatibility', { body: { ...cp, crop_a_id: crop.id } }))}>Save relationship</Button>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
        <Typography variant="subtitle2" sx={{ gridColumn: '1 / -1' }}>Add disease</Typography>
        <TextField size="small" label="Disease" value={dz.disease_name || ''} onChange={(e) => setDz({ ...dz, disease_name: e.target.value })} />
        <TextField size="small" label="Pathogen" value={dz.pathogen || ''} onChange={(e) => setDz({ ...dz, pathogen: e.target.value || undefined })} />
        {sel(dz, setDz, 'susceptibility', 'Susceptibility', ['low', 'medium', 'high'])}
        <NumField form={dz} set={setDz} k="survival_years" label="Soil survival" unit="years" />
        <FormControlLabel control={<Checkbox checked={!!dz.soil_borne} onChange={(e) => setDz({ ...dz, soil_borne: e.target.checked })} />} label="Soil-borne (affects rotation)" />
        <Button variant="outlined" disabled={s.busy || !dz.disease_name} onClick={() => s.run(async () => { await api(`/crops/${crop.id}/diseases`, { body: dz }); setDz({ susceptibility: 'medium' }); })}>Add disease</Button>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
        <Typography variant="subtitle2" sx={{ gridColumn: '1 / -1' }}>Add pest</Typography>
        <TextField size="small" label="Pest" value={ps.pest_name || ''} onChange={(e) => setPs({ ...ps, pest_name: e.target.value })} />
        {sel(ps, setPs, 'susceptibility', 'Susceptibility', ['low', 'medium', 'high'])}
        <Button variant="outlined" sx={{ gridColumn: '1 / -1' }} disabled={s.busy || !ps.pest_name} onClick={() => s.run(async () => { await api(`/crops/${crop.id}/pests`, { body: ps }); setPs({ susceptibility: 'medium' }); })}>Add pest</Button>
      </Box>
    </Box>
  );
}
