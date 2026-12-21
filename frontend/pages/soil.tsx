import { Box, Button, Card, CardContent, Grid, MenuItem, Tab, Tabs, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { opts, RecordManager } from '../components/records';
import { DataTable, ErrorNote, NumField, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

export default function Soil() {
  const { can } = useAuth();
  const [rows, setRows] = useState<any[]>([]);
  const [farms, setFarms] = useState<any[]>([]);
  const [fields, setFields] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ sampled_on: new Date().toISOString().slice(0, 10), depth_from_cm: 0, depth_to_cm: 30 });
  const [res, setRes] = useState<any>({});
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'samples' | 'zones' | 'types'>('samples');
  const [zones, setZones] = useState<any[]>([]);
  const [types, setTypes] = useState<any[]>([]);
  const [zoneFarm, setZoneFarm] = useState<number | null>(null);
  const [zoneTick, setZoneTick] = useState(0);

  const load = () => api('/soil/samples').then(setRows).catch((e) => setError(errorText(e)));
  const loadTypes = () => api('/soil/types').then(setTypes).catch(() => undefined);
  useEffect(() => { load(); loadTypes(); api('/farms?limit=200').then((f) => { setFarms(f); if (f.length) setZoneFarm(f[0].id); }).catch(() => undefined); }, []);
  useEffect(() => {
    setZones([]);
    if (form.farm_id) {
      api(`/farms/${form.farm_id}/fields`).then(setFields).catch(() => setFields([]));
      api(`/soil/zones?farm_id=${form.farm_id}&limit=500`).then(setZones).catch(() => undefined);
    }
  }, [form.farm_id, zoneTick]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadTypes(); }, [tab]);
  const typeName = (id: number) => { const t = types.find((x) => x.id === id); return t ? `${t.name} (${t.classification_system || ''})` : '–'; };

  const save = async () => {
    setError(null);
    try { await api('/soil/samples', { body: { ...form, result: res } }); setRes({}); setForm({ ...form, sample_code: '' }); load(); setZoneTick(zoneTick + 1); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <PageHeader title="Soil management" subtitle="Soil samples and laboratory results (FR-018). The latest result per field feeds suitability and allocation checks." />
      <ErrorNote error={error} />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab value="samples" label="Samples & tests" /><Tab value="zones" label="Soil zones" /><Tab value="types" label="Soil classification" />
      </Tabs>
      {tab === 'zones' && <>
        <TextField select size="small" label="Farm" value={zoneFarm || ''} onChange={(e) => setZoneFarm(Number(e.target.value) || null)} sx={{ minWidth: 320, mb: 2 }}>
          {farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>
        {zoneFarm && <RecordManager title="Soil zones" perm="soil.create" list={`/soil/zones?farm_id=${zoneFarm}&limit=500&_=${zoneTick}`} create="/soil/zones"
          remove={(r) => `/soil/zones/${r.id}`} update={(r) => `/soil/zones/${r.id}`} fixed={{ farm_id: zoneFarm }}
          fields={[{ k: 'name', label: 'Zone name', required: true }, { k: 'soil_type_id', label: 'Soil type', type: 'select', options: opts(types, (t) => `${t.name} (${t.classification_system || ''})`) },
            { k: 'area_m2', label: 'Area', type: 'number', unit: 'm²' }]}
          cols={[{ key: 'name', label: 'Zone' }, { key: 'soil_type_id', label: 'Soil type', render: (r) => typeName(r.soil_type_id) },
            { key: 'area_m2', label: 'Area m²', align: 'right', render: (r) => (r.area_m2 != null ? Number(r.area_m2).toLocaleString() : '–') },
            { key: 'samples', label: 'Samples', align: 'right', render: (r) => rows.filter((x) => x.soil_zone_id === r.id).length }]}
          note="Management zones with a soil type; samples can be assigned to a zone when they are recorded." />}
      </>}
      {tab === 'types' && <RecordManager title="Soil classification catalogue" perm="soil.create" list={`/soil/types?_=${types.length}`} create="/soil/types"
        remove={(r) => `/soil/types/${r.id}`} update={(r) => `/soil/types/${r.id}`}
        fields={[{ k: 'code', label: 'Code (A-Z, 0-9, _)', required: true }, { k: 'name', label: 'Name', required: true }, { k: 'classification_system', label: 'System', default: 'USDA texture' },
          { k: 'texture_class', label: 'Texture class' }, { k: 'description', label: 'Description' }]}
        cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'classification_system', label: 'System' }, { key: 'texture_class', label: 'Texture' }]}
        note="Shared reference data (USDA texture classes, WRB reference soil groups). Only a super administrator can change it; everyone can use it." />}
      {tab === 'samples' && <Grid container spacing={2}>
        {can('soil.create') && <Grid item xs={12} md={4}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Record a soil test</Typography>
            <TextField select size="small" label="Farm" value={form.farm_id || ''} onChange={(e) => setForm({ ...form, farm_id: Number(e.target.value), field_id: undefined })}>
              {farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>
            <TextField select size="small" label="Field" value={form.field_id || ''} onChange={(e) => setForm({ ...form, field_id: Number(e.target.value) || undefined })}>
              <MenuItem value="">(whole farm)</MenuItem>{fields.map((f) => <MenuItem key={f.id} value={f.id}>{f.code} {f.name}</MenuItem>)}</TextField>
            <TextField select size="small" label="Soil zone" value={form.soil_zone_id || ''} onChange={(e) => setForm({ ...form, soil_zone_id: Number(e.target.value) || undefined })}
              helperText={form.farm_id && !zones.length ? 'No soil zones on this farm yet (Soil zones tab).' : undefined}>
              <MenuItem value="">(none)</MenuItem>{zones.map((z) => <MenuItem key={z.id} value={z.id}>{z.name}</MenuItem>)}</TextField>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
              <TextField size="small" label="Sample code" value={form.sample_code || ''} onChange={(e) => setForm({ ...form, sample_code: e.target.value })} />
              <TextField size="small" type="date" label="Sampled on" InputLabelProps={{ shrink: true }} value={form.sampled_on} onChange={(e) => setForm({ ...form, sampled_on: e.target.value })} />
              <NumField form={form} set={setForm} k="depth_from_cm" label="Depth from" unit="cm" />
              <NumField form={form} set={setForm} k="depth_to_cm" label="Depth to" unit="cm" />
              <NumField form={res} set={setRes} k="ph" label="pH" />
              <NumField form={res} set={setRes} k="organic_matter_pct" label="Organic matter" unit="%" />
              <NumField form={res} set={setRes} k="sand_pct" label="Sand" unit="%" />
              <NumField form={res} set={setRes} k="clay_pct" label="Clay" unit="%" />
              <NumField form={res} set={setRes} k="silt_pct" label="Silt" unit="%" />
              <NumField form={res} set={setRes} k="ec_ds_m" label="EC" unit="dS/m" />
              <NumField form={res} set={setRes} k="n_mg_kg" label="N" unit="mg/kg" />
              <NumField form={res} set={setRes} k="p_mg_kg" label="P" unit="mg/kg" />
              <NumField form={res} set={setRes} k="k_mg_kg" label="K" unit="mg/kg" />
              <NumField form={res} set={setRes} k="moisture_pct" label="Moisture" unit="%" />
            </Box>
            <Typography variant="caption" color="text.secondary">Texture class is derived from sand/silt/clay (USDA triangle) when not given.</Typography>
            <Button variant="contained" onClick={save}>Save</Button>
          </CardContent></Card>
        </Grid>}
        <Grid item xs={12} md={can('soil.create') ? 8 : 12}>
          <Card variant="outlined">
            <DataTable rows={rows} cols={[{ key: 'sample_code', label: 'Sample' }, { key: 'sampled_on', label: 'Date', render: (r) => String(r.sampled_on).slice(0, 10) },
              { key: 'zone_name', label: 'Zone', render: (r) => r.zone_name || '–' }, { key: 'texture_class', label: 'Texture' },
              { key: 'ph', label: 'pH', align: 'right' }, { key: 'organic_matter_pct', label: 'OM %', align: 'right' }, { key: 'n_mg_kg', label: 'N', align: 'right' },
              { key: 'p_mg_kg', label: 'P', align: 'right' }, { key: 'k_mg_kg', label: 'K', align: 'right' }, { key: 'ec_ds_m', label: 'EC', align: 'right' }]} />
          </Card>
        </Grid>
      </Grid>}
    </>
  );
}
