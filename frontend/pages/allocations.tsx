import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedIn';
import GrassIcon from '@mui/icons-material/Grass';
import PendingActionsIcon from '@mui/icons-material/PendingActions';
import ShoppingBasketIcon from '@mui/icons-material/ShoppingBasket';
import SpaIcon from '@mui/icons-material/Spa';
import StraightenIcon from '@mui/icons-material/Straighten';
import { Alert, Box, Button, Card, CardContent, Grid, MenuItem, Tab, Tabs, TextField, Typography } from '@mui/material';
import { AllocationCompare, AllocationHistory } from '../components/AllocationCompare';
import React, { useEffect, useState } from 'react';
import { dateCol, numCol, today } from '../components/records';
import { DataTable, ErrorNote, NumField, PageHeader, Stat, statGrid } from '../components/ui';
import { api, errorText, fmt } from '../lib/api';
import { useAuth } from '../lib/auth';

/** Allowed next states; approval also needs allocations.approve on the server. */
/** Button text for moving an allocation to each state. */
const ACTION: Record<string, string> = { planned: 'Back to planned', approved: 'Approve', planted: 'Mark planted', harvested: 'Mark harvested', cancelled: 'Cancel' };
const NEXT: Record<string, string[]> = { planned: ['approved', 'cancelled'], approved: ['planned', 'planted', 'cancelled'], planted: ['harvested', 'cancelled'], harvested: [], cancelled: [] };

export default function Allocations() {
  const { can, units } = useAuth();
  const [rows, setRows] = useState<any[]>([]);
  const [farms, setFarms] = useState<any[]>([]);
  const [fields, setFields] = useState<any[]>([]);
  const [plots, setPlots] = useState<any[]>([]);
  const [crops, setCrops] = useState<any[]>([]);
  const [varieties, setVarieties] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ planting_date: today() });
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'list' | 'compare' | 'history'>('list');

  const load = () => api('/crop-allocations').then(setRows).catch((e) => setError(errorText(e)));
  useEffect(() => {
    load();
    api('/farms?limit=200').then(setFarms).catch(() => undefined);
    api('/crops?limit=500').then(setCrops).catch(() => undefined);
  }, []);
  useEffect(() => { setFields([]); if (form.farm_id) api(`/farms/${form.farm_id}/fields`).then(setFields).catch(() => undefined); }, [form.farm_id]);
  useEffect(() => { setPlots([]); if (form.field_id) api(`/plots?field_id=${form.field_id}&limit=500`).then(setPlots).catch(() => undefined); }, [form.field_id]);
  useEffect(() => { setVarieties([]); if (form.crop_id) api(`/crops/${form.crop_id}/varieties`).then(setVarieties).catch(() => undefined); }, [form.crop_id]);

  const pick = (k: string, v: any, reset: string[] = []) => {
    const next = { ...form, [k]: v === '' ? undefined : Number(v) };
    for (const r of reset) delete next[r];
    // default the area to the chosen plot / field size
    if (k === 'plot_id' && v) next.allocated_area_m2 = Number((plots.find((p) => p.id === Number(v)) || {}).area_m2) || next.allocated_area_m2;
    if (k === 'field_id' && v) next.allocated_area_m2 = Number((fields.find((f) => f.id === Number(v)) || {}).usable_area_m2 || (fields.find((f) => f.id === Number(v)) || {}).area_m2) || next.allocated_area_m2;
    setForm(next);
  };

  const create = async () => {
    setError(null); setWarnings([]);
    try {
      const r = await api('/crop-allocations', { body: form });
      setWarnings(r.warnings || []);
      setForm({ planting_date: form.planting_date, farm_id: form.farm_id });
      load();
    } catch (e) { setError(errorText(e)); }
  };
  const setStatus = async (r: any, status: string) => {
    setError(null);
    try { await api(`/crop-allocations/${r.id}/status`, { method: 'PUT', body: { status } }); load(); } catch (e) { setError(errorText(e)); }
  };

  const sel = (label: string, k: string, list: any[], text: (x: any) => string, reset: string[] = [], required = false) => (
    <TextField select size="small" label={label} required={required} value={form[k] || ''} onChange={(e) => pick(k, e.target.value, reset)}>
      {!required && <MenuItem value="">(none)</MenuItem>}
      {list.map((x) => <MenuItem key={x.id} value={x.id}>{text(x)}</MenuItem>)}
    </TextField>
  );

  return (
    <>
      <PageHeader title="Crop allocation" subtitle="Assign crops to fields and plots (FR-009). Area is checked against the field's usable area; population and expected harvest are calculated from spacing and maturity." />
      <ErrorNote error={error} />
      {(() => {
        const active = rows.filter((r) => ['planned', 'approved', 'planted'].indexOf(r.status) >= 0);
        const n = (s: string) => fmt.num(rows.filter((r) => r.status === s).length);
        return (
          <Box sx={statGrid}>
            <Stat label="Active allocations" value={fmt.num(active.length)} icon={<AssignmentTurnedInIcon />} />
            <Stat label="Active area" value={fmt.area(active.reduce((s, r) => s + Number(r.allocated_area_m2 || 0), 0), units)} icon={<StraightenIcon />} tone="teal" />
            <Stat label="Awaiting approval" value={n('planned')} icon={<PendingActionsIcon />} tone="amber" />
            <Stat label="Planted" value={n('planted')} icon={<SpaIcon />} tone="blue" />
            <Stat label="Harvested" value={n('harvested')} icon={<ShoppingBasketIcon />} tone="purple" />
            <Stat label="Crops in use" value={fmt.num(new Set(active.map((r) => r.crop_id)).size)} icon={<GrassIcon />} />
          </Box>
        );
      })()}
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab value="list" label="Allocations" /><Tab value="compare" label="Compare" /><Tab value="history" label="History" />
      </Tabs>
      {tab === 'compare' && <AllocationCompare allocations={rows} crops={crops} />}
      {tab === 'history' && <AllocationHistory farms={farms} />}
      {tab === 'list' && <Grid container spacing={2}>
        {can('allocations.create') && <Grid item xs={12} md={4}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>New allocation</Typography>
            {sel('Farm', 'farm_id', farms, (f) => f.name, ['field_id', 'plot_id'], true)}
            {sel('Field', 'field_id', fields, (f) => `${f.code} ${f.name} (${fmt.area(f.usable_area_m2 || f.area_m2, units)})`, ['plot_id'])}
            {plots.length > 0 && sel('Plot', 'plot_id', plots, (p) => `${p.code} (${fmt.area(p.area_m2, units)})`)}
            {sel('Crop', 'crop_id', crops, (c) => c.common_name, ['variety_id'], true)}
            {varieties.length > 0 && sel('Variety', 'variety_id', varieties, (v) => v.name)}
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
              <NumField form={form} set={setForm} k="allocated_area_m2" label="Area" unit="m²" />
              <TextField size="small" type="date" label="Planting date" InputLabelProps={{ shrink: true }} value={form.planting_date || ''} onChange={(e) => setForm({ ...form, planting_date: e.target.value || undefined })} />
              <NumField form={form} set={setForm} k="row_spacing_m" label="Row spacing" unit="m" />
              <NumField form={form} set={setForm} k="plant_spacing_m" label="Plant spacing" unit="m" />
            </Box>
            <Typography variant="caption" color="text.secondary">Leave spacing empty to use the crop's open-field spacing rule.</Typography>
            <Button variant="contained" onClick={create} disabled={!form.farm_id || !form.crop_id || !form.allocated_area_m2}>Create (status: planned)</Button>
            {warnings.map((w) => <Alert key={w} severity="warning">{w}</Alert>)}
          </CardContent></Card>
        </Grid>}
        <Grid item xs={12} md={can('allocations.create') ? 8 : 12}>
          <Card variant="outlined">
            <DataTable rows={rows} cols={[
              { key: 'crop_name', label: 'Crop', render: (r) => <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}><Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: r.color_hex || '#8BC34A' }} />{r.crop_name}{r.variety_name ? ` · ${r.variety_name}` : ''}</Box> },
              { key: 'field_name', label: 'Field / plot', render: (r) => [r.field_name, r.plot_code].filter(Boolean).join(' / ') || '–' },
              { key: 'allocated_area_m2', label: 'Area', align: 'right', render: (r) => fmt.area(r.allocated_area_m2, units) },
              numCol('plant_population', 'Plants', 0), dateCol('planting_date', 'Planting'), dateCol('expected_harvest_date', 'Harvest (est.)'),
              { key: 'status', label: 'Status' },
              { key: '_a', label: '', align: 'right', render: (r) => can('allocations.edit') ? (NEXT[r.status] || [])
                .filter((s) => s !== 'approved' || can('allocations.approve'))
                .map((s) => <Button key={s} size="small" color={s === 'cancelled' ? 'inherit' : 'primary'} onClick={() => setStatus(r, s)}>{ACTION[s] || s}</Button>) : null },
            ]} empty="No allocations yet." />
          </Card>
        </Grid>
      </Grid>}
    </>
  );
}
