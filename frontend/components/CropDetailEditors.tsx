/**
 * Crop master data (FR-008): base fields, varieties (with rootstock and pollination group), planting and
 * harvest seasons, root and canopy characteristics, and the family rotation restriction.
 * Reference crops are edited by a super administrator only; the server enforces this again.
 */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { DataTable, ErrorNote, NumField } from './ui';

const CATS = ['cereal', 'legume', 'vegetable', 'fruit', 'tree', 'root_tuber', 'oilseed', 'fibre', 'forage', 'herb', 'flower', 'other'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const month = (m: any) => (m ? MONTHS[Number(m) - 1] : '–');
const numOrU = (v: any) => (v == null || v === '' ? undefined : Number(v));

function useRun(onDone: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>) => {
    setError(null); setBusy(true);
    try { await fn(); onDone(); return true; } catch (e) { setError(errorText(e)); return false; } finally { setBusy(false); }
  };
  return { error, busy, run, setError };
}

export function EditCropDialog({ crop, open, onClose, onSaved }: { crop: any; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [families, setFamilies] = useState<any[]>([]);
  const [f, setF] = useState<any>({});
  const s = useRun(() => { onSaved(); onClose(); });
  useEffect(() => {
    if (!open) return;
    api('/crops/families').then(setFamilies).catch(() => undefined);
    setF({ common_name: crop.common_name, scientific_name: crop.scientific_name, species: crop.species || '', family_id: crop.family_id, category: crop.category,
      growth_duration_days: numOrU(crop.growth_duration_days), color_hex: crop.color_hex || '#7CB342', description: crop.description || '',
      is_perennial: !!Number(crop.is_perennial), is_nitrogen_fixer: !!Number(crop.is_nitrogen_fixer) });
  }, [open, crop]);
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  const save = () => s.run(() => {
    const body: any = { ...f };
    for (const k of ['species', 'description']) if (body[k] === '') body[k] = null;
    return api(`/crops/${crop.id}`, { method: 'PUT', body });
  });
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Edit {crop.common_name} ({crop.code})</DialogTitle>
      <DialogContent sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, pt: '8px !important' }}>
        <TextField size="small" label="Common name" value={f.common_name || ''} onChange={(e) => set('common_name', e.target.value)} />
        <TextField size="small" label="Scientific name" value={f.scientific_name || ''} onChange={(e) => set('scientific_name', e.target.value)} />
        <TextField size="small" label="Species" value={f.species || ''} onChange={(e) => set('species', e.target.value)} helperText="e.g. Solanum lycopersicum var. cerasiforme" />
        <TextField select size="small" label="Family" value={f.family_id || ''} onChange={(e) => set('family_id', Number(e.target.value))}>
          {families.map((x) => <MenuItem key={x.id} value={x.id}>{x.common_name || x.scientific_name}</MenuItem>)}</TextField>
        <TextField select size="small" label="Category" value={f.category || ''} onChange={(e) => set('category', e.target.value)}>
          {CATS.map((c) => <MenuItem key={c} value={c}>{c.replace('_', ' ')}</MenuItem>)}</TextField>
        <NumField form={f} set={setF} k="growth_duration_days" label="Growth duration" unit="days" />
        <TextField size="small" type="color" label="Colour" value={f.color_hex || '#7CB342'} onChange={(e) => set('color_hex', e.target.value)} />
        <Box>
          <FormControlLabel control={<Checkbox checked={!!f.is_perennial} onChange={(e) => set('is_perennial', e.target.checked)} />} label="Perennial" />
          <FormControlLabel control={<Checkbox checked={!!f.is_nitrogen_fixer} onChange={(e) => set('is_nitrogen_fixer', e.target.checked)} />} label="N-fixer" />
        </Box>
        <TextField size="small" multiline minRows={2} label="Description" value={f.description || ''} onChange={(e) => set('description', e.target.value)} sx={{ gridColumn: '1 / -1' }} />
        <Box sx={{ gridColumn: '1 / -1' }}><ErrorNote error={s.error} /></Box>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" disabled={s.busy} onClick={save}>Save</Button></DialogActions>
    </Dialog>
  );
}

export function CharacteristicsDialog({ crop, open, onClose, onSaved }: { crop: any; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({});
  const s = useRun(() => { onSaved(); onClose(); });
  useEffect(() => {
    if (!open) return;
    const c = crop.characteristics || {};
    setF({ root_depth_m: numOrU(c.root_depth_m), root_type: c.root_type || '', mature_height_m: numOrU(c.mature_height_m), canopy_width_m: numOrU(c.canopy_width_m),
      canopy_type: c.canopy_type || '', shade_tolerance: c.shade_tolerance || '', growth_habit: c.growth_habit || '' });
  }, [open, crop]);
  const sel = (k: string, label: string, options: string[]) => (
    <TextField select size="small" label={label} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
      <MenuItem value="">(not set)</MenuItem>{options.map((o) => <MenuItem key={o} value={o}>{o}</MenuItem>)}</TextField>
  );
  const save = () => s.run(() => {
    const body: any = {};
    for (const [k, v] of Object.entries(f)) body[k] = v === '' || v === undefined ? null : v;
    return api(`/crops/${crop.id}/characteristics`, { method: 'PUT', body });
  });
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Root and canopy – {crop.common_name}</DialogTitle>
      <DialogContent sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, pt: '8px !important' }}>
        <NumField form={f} set={setF} k="root_depth_m" label="Effective root depth" unit="m" />
        {sel('root_type', 'Root type', ['shallow', 'medium', 'deep', 'tap', 'fibrous'])}
        <NumField form={f} set={setF} k="mature_height_m" label="Mature height" unit="m" />
        <NumField form={f} set={setF} k="canopy_width_m" label="Canopy width" unit="m" />
        {sel('canopy_type', 'Canopy type', ['low', 'medium', 'tall', 'climbing', 'tree'])}
        {sel('shade_tolerance', 'Shade tolerance', ['low', 'medium', 'high'])}
        <TextField size="small" label="Growth habit" value={f.growth_habit || ''} onChange={(e) => setF({ ...f, growth_habit: e.target.value })} sx={{ gridColumn: '1 / -1' }} />
        <Typography variant="caption" color="text.secondary" sx={{ gridColumn: '1 / -1' }}>Root depth feeds irrigation (TAW) and intercropping root competition; height and shade tolerance feed light competition.</Typography>
        <Box sx={{ gridColumn: '1 / -1' }}><ErrorNote error={s.error} /></Box>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Cancel</Button><Button variant="contained" disabled={s.busy} onClick={save}>Save</Button></DialogActions>
    </Dialog>
  );
}

const emptyVariety = { name: '', maturity_days: undefined, potential_yield_t_ha: undefined, rootstock: '', pollination_group: '', notes: '' };

/** Varieties: maturity, potential yield, rootstock and pollination group (orchards, FR-017). */
export function VarietiesPanel({ crop, editable, onSaved }: { crop: any; editable: boolean; onSaved: () => void }) {
  const [f, setF] = useState<any>(emptyVariety);
  const [editing, setEditing] = useState<number | null>(null);
  const s = useRun(() => { setF(emptyVariety); setEditing(null); onSaved(); });
  const body = () => {
    const b: any = { ...f };
    for (const k of ['rootstock', 'pollination_group', 'notes']) if (b[k] === '') b[k] = editing ? null : undefined;
    return b;
  };
  const start = (v: any) => {
    setEditing(v.id);
    setF({ name: v.name, maturity_days: numOrU(v.maturity_days), potential_yield_t_ha: numOrU(v.potential_yield_t_ha), rootstock: v.rootstock || '', pollination_group: v.pollination_group || '', notes: v.notes || '' });
  };
  const del = (v: any) => { if (window.confirm(`Delete variety ${v.name}?`)) s.run(() => api(`/crops/${crop.id}/varieties/${v.id}`, { method: 'DELETE' })); };
  const varieties: any[] = crop.varieties || [];
  return (
    <Box>
      <Typography variant="subtitle2">Varieties</Typography>
      <DataTable rows={varieties} empty="No varieties recorded." cols={[
        { key: 'name', label: 'Variety' }, { key: 'maturity_days', label: 'Days', align: 'right' },
        { key: 'potential_yield_t_ha', label: 'Potential t/ha', align: 'right', render: (v) => (v.potential_yield_t_ha == null ? '–' : Number(v.potential_yield_t_ha)) },
        { key: 'rootstock', label: 'Rootstock', render: (v) => v.rootstock || '–' }, { key: 'pollination_group', label: 'Pollination', render: (v) => v.pollination_group || '–' },
        ...(editable ? [{ key: '_e', label: '', align: 'right' as const, render: (v: any) => <>
          <IconButton size="small" aria-label="edit variety" onClick={() => start(v)}><EditIcon fontSize="small" /></IconButton>
          <IconButton size="small" aria-label="delete variety" onClick={() => del(v)}><DeleteIcon fontSize="small" /></IconButton></> }] : []),
      ]} />
      {editable && <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mt: 1, ...(editing ? { p: 1, bgcolor: '#FFF8E1', borderRadius: 1 } : {}) }}>
        <Typography variant="caption" sx={{ gridColumn: '1 / -1' }}>{editing ? 'Editing variety' : 'Add variety'}</Typography>
        <TextField size="small" label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <NumField form={f} set={setF} k="maturity_days" label="Maturity" unit="days" />
        <NumField form={f} set={setF} k="potential_yield_t_ha" label="Potential yield" unit="t/ha" />
        <TextField size="small" label="Rootstock" value={f.rootstock} onChange={(e) => setF({ ...f, rootstock: e.target.value })} helperText="fruit trees: e.g. M9, MM106" />
        <TextField size="small" label="Pollination group" value={f.pollination_group} onChange={(e) => setF({ ...f, pollination_group: e.target.value })} helperText="flowering group, e.g. C or 3" />
        <TextField size="small" label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <Box sx={{ gridColumn: '1 / -1', display: 'flex', gap: 1 }}>
          <Button variant="outlined" disabled={s.busy || !f.name} onClick={() => s.run(() => editing
            ? api(`/crops/${crop.id}/varieties/${editing}`, { method: 'PUT', body: body() })
            : api(`/crops/${crop.id}/varieties`, { body: body() }))}>{editing ? 'Save variety' : 'Add variety'}</Button>
          {editing && <Button onClick={() => { setEditing(null); setF(emptyVariety); }}>Cancel</Button>}
        </Box>
      </Box>}
      <ErrorNote error={s.error} />
    </Box>
  );
}

/** Planting and harvest seasons by region. A season may wrap the year (e.g. Nov–Feb). */
export function SeasonsPanel({ crop, editable, onSaved }: { crop: any; editable: boolean; onSaved: () => void }) {
  const blank = { region: 'default', season_name: 'main' };
  const [f, setF] = useState<any>(blank);
  const [editing, setEditing] = useState<number | null>(null);
  const s = useRun(() => { setF(blank); setEditing(null); onSaved(); });
  const monthSel = (k: string, label: string, optional = false) => (
    <TextField select size="small" label={label} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value === '' ? (editing ? null : undefined) : Number(e.target.value) })}>
      {optional && <MenuItem value="">(none)</MenuItem>}
      {MONTHS.map((m, i) => <MenuItem key={m} value={i + 1}>{m}</MenuItem>)}</TextField>
  );
  const seasons: any[] = crop.seasons || [];
  return (
    <Box>
      <Typography variant="subtitle2">Planting and harvest seasons</Typography>
      <DataTable rows={seasons} empty="No seasons recorded." cols={[
        { key: 'region', label: 'Region' }, { key: 'season_name', label: 'Season' },
        { key: 'plant', label: 'Planting', render: (r) => `${month(r.plant_start_month)}–${month(r.plant_end_month)}` },
        { key: 'harvest', label: 'Harvest', render: (r) => (r.harvest_start_month ? `${month(r.harvest_start_month)}–${month(r.harvest_end_month)}` : '–') },
        ...(editable ? [{ key: '_e', label: '', align: 'right' as const, render: (r: any) => <>
          <IconButton size="small" aria-label="edit season" onClick={() => { setEditing(r.id); setF({ region: r.region, season_name: r.season_name, plant_start_month: r.plant_start_month,
            plant_end_month: r.plant_end_month, harvest_start_month: r.harvest_start_month, harvest_end_month: r.harvest_end_month }); }}><EditIcon fontSize="small" /></IconButton>
          <IconButton size="small" aria-label="delete season" onClick={() => window.confirm('Delete this season?') && s.run(() => api(`/crops/${crop.id}/seasons/${r.id}`, { method: 'DELETE' }))}><DeleteIcon fontSize="small" /></IconButton></> }] : []),
      ]} />
      {editable && <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mt: 1, ...(editing ? { p: 1, bgcolor: '#FFF8E1', borderRadius: 1 } : {}) }}>
        <TextField size="small" label="Region" value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} />
        <TextField size="small" label="Season name" value={f.season_name} onChange={(e) => setF({ ...f, season_name: e.target.value })} />
        {monthSel('plant_start_month', 'Plant from')}{monthSel('plant_end_month', 'Plant to')}
        {monthSel('harvest_start_month', 'Harvest from', true)}{monthSel('harvest_end_month', 'Harvest to', true)}
        <Box sx={{ gridColumn: '1 / -1', display: 'flex', gap: 1 }}>
          <Button variant="outlined" disabled={s.busy || !f.plant_start_month || !f.plant_end_month} onClick={() => s.run(() => editing
            ? api(`/crops/${crop.id}/seasons/${editing}`, { method: 'PUT', body: f }) : api(`/crops/${crop.id}/seasons`, { body: f }))}>{editing ? 'Save season' : 'Add season'}</Button>
          {editing && <Button onClick={() => { setEditing(null); setF(blank); }}>Cancel</Button>}
        </Box>
      </Box>}
      <Typography variant="caption" color="text.secondary">Yield prediction applies a 0.85 factor when the planting month falls outside every recorded season.</Typography>
      <ErrorNote error={s.error} />
    </Box>
  );
}

/** Rotation restriction from the crop's family (min gap in seasons); shared data, super administrator edits. */
export function RotationRestriction({ crop, canEditFamily, onSaved }: { crop: any; canEditFamily: boolean; onSaved: () => void }) {
  const fam = crop.family_detail;
  const [f, setF] = useState<any>({});
  const s = useRun(onSaved);
  useEffect(() => { if (fam) setF({ min_rotation_gap_seasons: Number(fam.min_rotation_gap_seasons), notes: fam.notes || '' }); }, [fam]);
  if (!fam) return null;
  return (
    <Box>
      <Typography variant="subtitle2">Rotation restriction</Typography>
      <Typography variant="body2">{crop.rotation_restriction}</Typography>
      {(crop.diseases || []).some((d: any) => Number(d.soil_borne)) && <Typography variant="body2" color="text.secondary">
        Soil-borne diseases: {(crop.diseases || []).filter((d: any) => Number(d.soil_borne)).map((d: any) => `${d.disease_name}${d.survival_years ? ` (survives ${Number(d.survival_years)} y)` : ''}`).join(', ')}; the rotation check also enforces these break periods.</Typography>}
      {fam.notes && <Typography variant="caption" color="text.secondary">{fam.notes}</Typography>}
      {canEditFamily && <Box sx={{ display: 'grid', gridTemplateColumns: '150px 1fr auto', gap: 1, mt: 1, alignItems: 'start' }}>
        <NumField form={f} set={setF} k="min_rotation_gap_seasons" label="Family gap (seasons)" />
        <TextField size="small" label="Notes" value={f.notes || ''} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <Button variant="outlined" disabled={s.busy} onClick={() => s.run(() => api(`/crops/families/${fam.id}`, { method: 'PUT', body: { min_rotation_gap_seasons: f.min_rotation_gap_seasons, notes: f.notes || null } }))}>Save</Button>
        <Typography variant="caption" color="text.secondary" sx={{ gridColumn: '1 / -1' }}>Applies to every crop of the {fam.common_name || fam.scientific_name} family, for all organisations.</Typography>
      </Box>}
      <ErrorNote error={s.error} />
    </Box>
  );
}

export function DeleteChildButton({ path, label, onDone }: { path: string; label: string; onDone: () => void }) {
  const s = useRun(onDone);
  return <IconButton size="small" aria-label={`delete ${label}`} disabled={s.busy} title={s.error || undefined}
    onClick={() => window.confirm(`Delete ${label}?`) && s.run(() => api(path, { method: 'DELETE' }))}><DeleteIcon fontSize="small" /></IconButton>;
}
