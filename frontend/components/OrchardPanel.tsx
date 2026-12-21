/** Orchard design (FR-017): block layout by planting system, save as a layout, register trees, track tree status. */
import { Alert, Box, Button, Card, CardContent, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import dynamic from 'next/dynamic';
import React, { useEffect, useMemo, useState } from 'react';
import { LayoutDocument } from '../../shared/layout';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import LayoutCanvas2D from './LayoutCanvas2D';
import { allocLabel, numCol, opts, Picker } from './records';
import { DataTable, ErrorNote, KeyValues, NumField } from './ui';

const Layout3D = dynamic(() => import('./Layout3D'), { ssr: false });

const SYSTEMS = [
  ['square', 'Square (rows = tree spacing)'], ['rectangular', 'Rectangular (row × tree spacing)'],
  ['triangular', 'Triangular / hexagonal (+15.5% trees)'], ['quincunx', 'Quincunx (square + centre filler)'],
];

export default function OrchardPanel() {
  const { can } = useAuth();
  const [crops, setCrops] = useState<any[]>([]);
  const [farms, setFarms] = useState<any[]>([]);
  const [fields, setFields] = useState<any[]>([]);
  const [allocations, setAllocations] = useState<any[]>([]);
  const [layouts, setLayouts] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ width: 100, length: 80, row_spacing: 6, tree_spacing: 4, system: 'rectangular', headland: 6, border: 3, tree_height: 4 });
  const [out, setOut] = useState<any>(null);
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [reg, setReg] = useState<any>({});
  const [trees, setTrees] = useState<any[]>([]);
  const [treeAlloc, setTreeAlloc] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [varieties, setVarieties] = useState<any[]>([]);

  useEffect(() => {
    api('/crops?category=fruit&limit=200').then((a) => api('/crops?category=tree&limit=200').then((b) => setCrops([...a, ...b]))).catch(() => undefined);
    api('/farms?limit=200').then(setFarms).catch(() => undefined);
    api('/crop-allocations').then(setAllocations).catch(() => undefined);
    api('/layouts').then((ls) => setLayouts(ls.filter((l: any) => l.layout_type === 'orchard'))).catch(() => undefined);
  }, [msg]);
  useEffect(() => {
    setVarieties([]);
    const c = crops.find((x) => x.code === form.crop_code);
    if (c) api(`/crops/${c.id}/varieties`).then(setVarieties).catch(() => undefined);
  }, [form.crop_code, crops]);
  useEffect(() => { setFields([]); if (form.farm_id) api(`/farms/${form.farm_id}/fields`).then(setFields).catch(() => undefined); }, [form.farm_id]);
  useEffect(() => {
    if (!treeAlloc) { setTrees([]); return; }
    api(`/orchards/tree-records?allocation_id=${treeAlloc}`).then(setTrees).catch((e) => setError(errorText(e)));
  }, [treeAlloc, msg]);
  const cropColors = useMemo(() => Object.fromEntries(crops.map((c) => [c.code, c.color_hex || '#43A047'])), [crops]);

  const generate = async (save: boolean) => {
    setError(null); setMsg(null);
    const body = { ...form };
    if (!save) { delete body.save_as; delete body.farm_id; delete body.field_id; }
    try {
      const r = await api('/orchards/layout', { body });
      setOut(r);
      if (save) setMsg(`Saved as layout #${r.layout_id} (draft, version 1). It can be edited in the layout designer.`);
    } catch (e) { setError(errorText(e)); }
  };
  const register = async () => {
    setError(null); setMsg(null);
    try { const r = await api('/orchards/register-trees', { body: reg }); setMsg(`Registered ${r.trees} trees in ${r.rows} rows.`); setTreeAlloc(reg.allocation_id); } catch (e) { setError(errorText(e)); }
  };
  const setTree = async (t: any, status: string) => {
    setError(null);
    const body: any = { status };
    if (status === 'replaced') { body.planted_on = new Date().toISOString().slice(0, 10); body.tree_age_years = 0; }
    try { await api(`/orchards/trees/${t.id}`, { method: 'PUT', body }); setMsg(`Tree ${t.row_no}-${t.position_no} marked ${status}.`); } catch (e) { setError(errorText(e)); }
  };

  const counts = trees.reduce((m: Record<string, number>, t) => ({ ...m, [t.status]: (m[t.status] || 0) + 1 }), {});

  return (
    <>
      <ErrorNote error={error} />
      {msg && <Alert severity="success" sx={{ mb: 2 }}>{msg}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={4}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Orchard block</Typography>
            <TextField select size="small" label="Planting system" value={form.system} onChange={(e) => setForm({ ...form, system: e.target.value })}>
              {SYSTEMS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField>
            <TextField select size="small" label="Fruit / tree crop" value={form.crop_code || ''} onChange={(e) => setForm({ ...form, crop_code: e.target.value || undefined })}>
              <MenuItem value="">(none)</MenuItem>{crops.map((c) => <MenuItem key={c.code} value={c.code}>{c.common_name}</MenuItem>)}</TextField>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
              <NumField form={form} set={setForm} k="width" label="Block width (E–W)" unit="m" />
              <NumField form={form} set={setForm} k="length" label="Block length (N–S)" unit="m" />
              <NumField form={form} set={setForm} k="row_spacing" label="Row spacing" unit="m" />
              <NumField form={form} set={setForm} k="tree_spacing" label="Tree spacing" unit="m" />
              <NumField form={form} set={setForm} k="headland" label="Headland" unit="m" />
              <NumField form={form} set={setForm} k="border" label="Side border" unit="m" />
              <NumField form={form} set={setForm} k="pollinizer_every" label="Pollinizer 1 in" />
              <NumField form={form} set={setForm} k="tree_height" label="Tree height" unit="m" />
              <NumField form={form} set={setForm} k="row_bearing_deg" label="Row bearing (0 = N–S, 90 = E–W)" unit="°" />
            </Box>
            {varieties.length > 0 && <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
              <TextField select size="small" label="Main variety" value={form.main_variety_id || ''} onChange={(e) => setForm({ ...form, main_variety_id: Number(e.target.value) || undefined })}>
                <MenuItem value="">(none)</MenuItem>{varieties.map((v) => <MenuItem key={v.id} value={v.id}>{v.name}{v.rootstock ? ` on ${v.rootstock}` : ''}{v.pollination_group ? ` [${v.pollination_group}]` : ''}</MenuItem>)}</TextField>
              <TextField select size="small" label="Pollinizer variety" value={form.pollinizer_variety_id || ''} onChange={(e) => setForm({ ...form, pollinizer_variety_id: Number(e.target.value) || undefined })}>
                <MenuItem value="">(none)</MenuItem>{varieties.map((v) => <MenuItem key={v.id} value={v.id}>{v.name}{v.pollination_group ? ` [${v.pollination_group}]` : ''}</MenuItem>)}</TextField>
            </Box>}
            {varieties.length > 0 && <Typography variant="caption" color="text.secondary">Pollination group = "incompatibility group/flowering group", e.g. "III/4"; "SC" marks self-compatible varieties. Varieties and rootstocks are edited on the crop master page.</Typography>}
            <Button variant="contained" onClick={() => generate(false)}>Preview</Button>
            {can('orchards.create') && <>
              <Typography variant="caption" color="text.secondary">Save the block as an orchard layout:</Typography>
              <TextField select size="small" label="Farm" value={form.farm_id || ''} onChange={(e) => setForm({ ...form, farm_id: Number(e.target.value) || undefined, field_id: undefined })}>
                {farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>
              <TextField select size="small" label="Field" value={form.field_id || ''} onChange={(e) => setForm({ ...form, field_id: Number(e.target.value) || undefined })}>
                <MenuItem value="">(none)</MenuItem>{fields.map((f) => <MenuItem key={f.id} value={f.id}>{f.code} {f.name}</MenuItem>)}</TextField>
              <TextField size="small" label="Layout name" value={form.save_as || ''} onChange={(e) => setForm({ ...form, save_as: e.target.value || undefined })} />
              <Button variant="outlined" disabled={!form.farm_id || !form.save_as} onClick={() => generate(true)}>Save as layout</Button>
            </>}
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} md={8}>
          {out && out.pollination && <Alert severity={out.pollination.compatible === false ? 'error' : out.pollination.compatible ? 'success' : 'warning'} sx={{ mb: 2 }}>
            <b>Pollination: {out.pollination.main.name} × {out.pollination.pollinizer.name}: {out.pollination.compatible === false ? 'not compatible' : out.pollination.compatible ? 'compatible' : 'unknown'}.</b>
            {' '}{out.pollination.notes.join('; ')}.
            {(out.pollination.main.rootstock || out.pollination.pollinizer.rootstock) && ` Rootstocks: ${out.pollination.main.rootstock || '–'} / ${out.pollination.pollinizer.rootstock || '–'}.`}
          </Alert>}
          {out && <Card variant="outlined" sx={{ mb: 2 }}><CardContent>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={5}><KeyValues data={{ trees: out.trees, rows: out.rows, pollinizers: out.pollinizers, 'row bearing (°)': out.row_bearing_deg,
                'design density (trees/ha)': out.density_trees_per_ha, 'actual density incl. headlands (trees/ha)': out.actual_trees_per_ha }} /></Grid>
              <Grid item xs={12} sm={7}>
                {out.document ? <>
                  <Stack direction="row" sx={{ mb: 1 }}><Button size="small" onClick={() => setView(view === '2d' ? '3d' : '2d')}>Show {view === '2d' ? '3D' : '2D'}</Button></Stack>
                  <Box sx={{ height: 360, border: '1px solid #e0e0e0' }}>
                    {view === '2d'
                      ? <LayoutCanvas2D doc={out.document as LayoutDocument} selected={null} tool="select" snap={false} cropColors={cropColors} issuesFor={new Set()} showPlants={false} onSelect={() => undefined} onChange={() => undefined} onAdd={() => undefined} />
                      : <Layout3D doc={out.document as LayoutDocument} cropColors={cropColors} />}
                  </Box>
                </> : <Typography variant="body2" color="text.secondary">Saved layouts open in the layout designer (Layouts page) for 2D/3D viewing and editing.</Typography>}
              </Grid>
            </Grid>
          </CardContent></Card>}

          <Card variant="outlined" sx={{ mb: 2 }}><CardContent sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Register trees</Typography>
            <Typography variant="body2" color="text.secondary">Creates one record per tree from a saved orchard layout, linked to a crop allocation on the same farm, so missing and replaced trees can be tracked.</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 1 }}>
              <TextField select size="small" label="Allocation" value={reg.allocation_id || ''} onChange={(e) => setReg({ ...reg, allocation_id: Number(e.target.value) || undefined })}>
                {allocations.map((a) => <MenuItem key={a.id} value={a.id}>{allocLabel(a)}</MenuItem>)}</TextField>
              <TextField select size="small" label="Orchard layout" value={reg.layout_id || ''} onChange={(e) => setReg({ ...reg, layout_id: Number(e.target.value) || undefined })}>
                {layouts.map((l) => <MenuItem key={l.id} value={l.id}>{l.name} ({l.farm_name})</MenuItem>)}</TextField>
              <TextField size="small" type="date" label="Planted on" InputLabelProps={{ shrink: true }} value={reg.planted_on || ''} onChange={(e) => setReg({ ...reg, planted_on: e.target.value || undefined })} />
              <NumField form={reg} set={setReg} k="tree_age_years" label="Tree age" unit="years" />
            </Box>
            <Box><Button variant="contained" disabled={!can('orchards.create') || !reg.allocation_id || !reg.layout_id} onClick={register}>Register</Button></Box>
          </CardContent></Card>

          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Tree records</Typography>
            <Picker label="Allocation" value={treeAlloc} onChange={(v) => setTreeAlloc(v ? Number(v) : null)} options={opts(allocations, allocLabel)} />
            {treeAlloc && <Typography variant="body2" sx={{ mb: 1 }}>{Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'No trees registered for this allocation.'}</Typography>}
            <Box sx={{ maxHeight: 420, overflow: 'auto' }}>
              <DataTable rows={trees.slice(0, 500)} cols={[numCol('row_no', 'Row', 0), numCol('position_no', 'Tree', 0), numCol('x_m', 'x m', 1), numCol('y_m', 'y m', 1),
                { key: 'status', label: 'Status' }, { key: 'planted_on', label: 'Planted', render: (r) => (r.planted_on ? String(r.planted_on).slice(0, 10) : '–') }, numCol('tree_age_years', 'Age', 1),
                { key: '_a', label: '', align: 'right', render: (r) => can('orchards.edit') ? ['missing', 'replaced', 'removed'].filter((s) => s !== r.status)
                  .map((s) => <Button key={s} size="small" color={s === 'removed' ? 'inherit' : 'primary'} onClick={() => setTree(r, s)}>{s.charAt(0).toUpperCase() + s.slice(1)}</Button>) : null }]}
                empty={treeAlloc ? 'No trees.' : 'Choose an allocation.'} />
            </Box>
            {trees.length > 500 && <Typography variant="caption" color="text.secondary">Showing the first 500 of {trees.length} trees.</Typography>}
          </CardContent></Card>
        </Grid>
      </Grid>
    </>
  );
}
