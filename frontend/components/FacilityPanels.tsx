/**
 * Panels for a selected CEA structure (FR-013/014/015/016): zones, grow lights, per-shelf crops
 * and production cycles, plus farm-level environmental zones.
 */
import { Alert, Box, Button, Card, CardContent, Chip, MenuItem, TextField, Tooltip, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateCol, numCol, opts, Picker, RecordManager } from './records';
import { DataTable, KeyValues, NumField } from './ui';

export type FacilityType = 'greenhouse' | 'hydroponic_system' | 'aquaponic_system' | 'vertical_facility';

/** Farm-level environmental zones with target ranges; readings logged against them are checked by the environment panel. */
export function EnvironmentalZones() {
  const [farms, setFarms] = useState<any[]>([]);
  const [farmId, setFarmId] = useState<number | null>(null);
  useEffect(() => { api('/farms?limit=200').then((f) => { setFarms(f); if (f.length) setFarmId(f[0].id); }).catch(() => undefined); }, []);
  const fields = [{ k: 'name', label: 'Zone name', required: true },
    { k: 'zone_type', label: 'Type', type: 'select' as const, required: true, default: 'ventilation', options: ['ventilation', 'lighting', 'temperature', 'humidity', 'air_circulation', 'microclimate'] },
    { k: 'target_min', label: 'Target min', type: 'number' as const }, { k: 'target_max', label: 'Target max', type: 'number' as const },
    { k: 'unit', label: 'Unit', default: '°C' }];
  return (
    <>
      <Picker label="Farm" value={farmId} onChange={(v) => setFarmId(v ? Number(v) : null)} options={opts(farms, (f) => f.name)} />
      {farmId && <RecordManager title="Environmental zones" perm="greenhouses.create" list={`/greenhouses/environmental-zones?farm_id=${farmId}&limit=500`}
        create="/greenhouses/environmental-zones" remove={(r) => `/greenhouses/environmental-zones/${r.id}`} update={(r) => `/greenhouses/environmental-zones/${r.id}`}
        fixed={{ farm_id: farmId }} fields={fields}
        cols={[{ key: 'name', label: 'Zone' }, { key: 'zone_type', label: 'Type', render: (r) => String(r.zone_type).replace('_', ' ') },
          { key: 'target', label: 'Target', render: (r) => (r.target_min == null && r.target_max == null ? '–' : `${r.target_min != null ? Number(r.target_min) : '…'} – ${r.target_max != null ? Number(r.target_max) : '…'} ${r.unit || ''}`) }]}
        note="Ventilation, lighting, temperature, humidity, air-circulation and microclimate zones. Targets are used to flag readings; CLIS never controls fans, heaters or lights." />}
    </>
  );
}

/** Zones inside one greenhouse. */
export function GreenhouseZones({ greenhouse }: { greenhouse: any }) {
  return (
    <RecordManager title={`Zones in ${greenhouse.name}`} perm="greenhouses.create" list={`/greenhouses/zones?greenhouse_id=${greenhouse.id}&limit=500`}
      create="/greenhouses/zones" remove={(r) => `/greenhouses/zones/${r.id}`} update={(r) => `/greenhouses/zones/${r.id}`} fixed={{ greenhouse_id: greenhouse.id }}
      reloadKey={greenhouse.id}
      fields={[{ k: 'name', label: 'Name', required: true },
        { k: 'zone_type', label: 'Type', type: 'select', required: true, default: 'growing', options: ['growing', 'walkway', 'ventilation', 'lighting', 'irrigation', 'propagation'] },
        { k: 'x_m', label: 'x', type: 'number', unit: 'm' }, { k: 'y_m', label: 'y', type: 'number', unit: 'm' },
        { k: 'width_m', label: 'Width', type: 'number', unit: 'm' }, { k: 'length_m', label: 'Length', type: 'number', unit: 'm' }]}
      cols={[{ key: 'name', label: 'Zone' }, { key: 'zone_type', label: 'Type' }, numCol('x_m', 'x', 2), numCol('y_m', 'y', 2), numCol('width_m', 'W m', 2), numCol('length_m', 'L m', 2),
        { key: 'area', label: 'Area m²', align: 'right', render: (r) => (r.width_m != null && r.length_m != null ? (Number(r.width_m) * Number(r.length_m)).toFixed(1) : '–') }]}
      note={`Positions are from the south-west corner of the ${Number(greenhouse.width_m)} × ${Number(greenhouse.length_m)} m house; zones with a position are drawn on the layout.`} />
  );
}

/** Grow lights for a greenhouse (on its zones) or a vertical farm (on its shelves), with the DLI and energy summary. */
export function LightingPanel({ kind, facility, structure }: { kind: 'greenhouses' | 'vertical-farms'; facility: any; structure: any }) {
  const { can } = useAuth();
  const mod = kind === 'greenhouses' ? 'greenhouses' : 'vertical';
  const [data, setData] = useState<any>(null);
  const [zones, setZones] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ power_w: 150, ppfd_umol_m2_s: 250, photoperiod_h: 16, count: 1, per_shelf: 1 });
  const [error, setError] = useState<string | null>(null);
  const load = () => api(`/${kind}/${facility.id}/lights`).then(setData).catch((e) => setError(errorText(e)));
  useEffect(() => {
    load();
    if (kind === 'greenhouses') api(`/greenhouses/zones?greenhouse_id=${facility.id}&limit=500`).then(setZones).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facility.id, structure]);
  const add = async () => {
    setError(null);
    const body: any = { model: form.model, power_w: form.power_w, ppfd_umol_m2_s: form.ppfd_umol_m2_s, photoperiod_h: form.photoperiod_h };
    if (kind === 'greenhouses') { body.greenhouse_zone_id = form.zone_id; body.count = form.count; }
    else { body.per_shelf = form.per_shelf; body.level_from = form.level_from; body.level_to = form.level_to; if (form.rack_id) body.rack_ids = [form.rack_id]; }
    try { await api(`/${kind}/${facility.id}/lights`, { body }); load(); } catch (e) { setError(errorText(e)); }
  };
  const del = async (l: any) => { try { await api(`/greenhouses/lights/${l.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); } };
  const racks: any[] = (structure && structure.racks) || [];
  return (
    <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Lighting</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Fixtures and their daily light integral (DLI) and energy use. Enter the PPFD the fixture gives at the canopy.</Typography>
      {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
      {can(`${mod}.edit`) && <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1, mb: 1.5 }}>
        {kind === 'greenhouses'
          ? <TextField select size="small" label="Zone" value={form.zone_id || ''} onChange={(e) => setForm({ ...form, zone_id: Number(e.target.value) || undefined })}>
              {zones.map((z) => <MenuItem key={z.id} value={z.id}>{z.name} ({z.zone_type})</MenuItem>)}</TextField>
          : <TextField select size="small" label="Rack" value={form.rack_id || ''} onChange={(e) => setForm({ ...form, rack_id: Number(e.target.value) || undefined })}>
              <MenuItem value="">(all racks)</MenuItem>{racks.map((r) => <MenuItem key={r.id} value={r.id}>{r.rack_code}</MenuItem>)}</TextField>}
        <TextField size="small" label="Model" value={form.model || ''} onChange={(e) => setForm({ ...form, model: e.target.value || undefined })} />
        <NumField form={form} set={setForm} k="power_w" label="Power" unit="W" />
        <NumField form={form} set={setForm} k="ppfd_umol_m2_s" label="PPFD" unit="µmol/m²/s" />
        <NumField form={form} set={setForm} k="photoperiod_h" label="Photoperiod" unit="h" />
        {kind === 'greenhouses' ? <NumField form={form} set={setForm} k="count" label="Fixtures" />
          : <><NumField form={form} set={setForm} k="level_from" label="Level from" /><NumField form={form} set={setForm} k="level_to" label="Level to" /><NumField form={form} set={setForm} k="per_shelf" label="Per shelf" /></>}
        <Button variant="contained" onClick={add} disabled={kind === 'greenhouses' ? !form.zone_id : !racks.length}>Add fixtures</Button>
      </Box>}
      {kind === 'greenhouses' && !zones.length && <Typography variant="caption" color="text.secondary">Add a zone (e.g. a lighting zone) first.</Typography>}
      {data && <>
        <KeyValues data={{ fixtures: data.totals.fixtures, power_kw: data.totals.power_kw, kwh_per_day: data.totals.kwh_per_day, kwh_per_year: data.totals.kwh_per_year }} />
        <DataTable rows={data.groups} empty="No fixtures yet."
          cols={[{ key: 'group', label: kind === 'greenhouses' ? 'Zone' : 'Shelf level' }, numCol('fixtures', 'Fixtures', 0), numCol('power_w', 'W', 0),
            numCol('ppfd_umol_m2_s', 'PPFD', 0), numCol('photoperiod_h', 'h', 1), numCol('dli_mol_m2_day', 'DLI mol/m²/d', 1), numCol('power_density_w_m2', 'W/m²', 0),
            numCol('kwh_per_day', 'kWh/d', 2), { key: 'note', label: '', render: (g) => g.note ? <Typography variant="caption" color="warning.main">{g.note}</Typography> : '' }]} />
        {can(`${mod}.edit`) && data.lights.length > 0 && <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
          {data.lights.slice(0, 60).map((l: any) => <Chip key={l.id} size="small" label={`${l.zone_name || `${l.rack_code}/${l.level_no}`} · ${Number(l.power_w)} W`} onDelete={() => del(l)} />)}
          {data.lights.length > 60 && <Typography variant="caption">+{data.lights.length - 60} more</Typography>}
        </Box>}
        <Typography variant="caption" color="text.secondary">{data.method}</Typography>
      </>}
    </CardContent></Card>
  );
}

/** Per-shelf crop assignment for a vertical farm (growing layers). */
export function ShelfAssignment({ facility, structure, crops, onSaved }: { facility: any; structure: any; crops: any[]; onSaved: () => void }) {
  const { can } = useAuth();
  const [form, setForm] = useState<any>({});
  const [error, setError] = useState<string | null>(null);
  const racks: any[] = (structure && structure.racks) || [];
  const levels = Math.max(0, ...racks.map((r) => r.shelves.length));
  const apply = async () => {
    setError(null);
    try {
      await api(`/vertical-farms/${facility.id}/shelves`, { method: 'PUT', body: { rack_ids: form.rack_id ? [form.rack_id] : undefined, level_from: form.level_from, level_to: form.level_to,
        crop_id: form.crop_id || null, plants_per_m2: form.plants_per_m2 } });
      onSaved();
    } catch (e) { setError(errorText(e)); }
  };
  const colorOf = (code?: string) => (crops.find((c) => c.code === code) || {}).color_hex || '#9CCC65';
  if (!racks.length) return <Alert severity="info" sx={{ mt: 2 }}>Generate the racks to assign crops per shelf.</Alert>;
  return (
    <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Growing layers: crop per shelf</Typography>
      {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
      {can('vertical.edit') && <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1, mb: 1.5 }}>
        <TextField select size="small" label="Rack" value={form.rack_id || ''} onChange={(e) => setForm({ ...form, rack_id: Number(e.target.value) || undefined })}>
          <MenuItem value="">(all racks)</MenuItem>{racks.map((r) => <MenuItem key={r.id} value={r.id}>{r.rack_code}</MenuItem>)}</TextField>
        <NumField form={form} set={setForm} k="level_from" label="Level from" /><NumField form={form} set={setForm} k="level_to" label="Level to" />
        <TextField select size="small" label="Crop" value={form.crop_id || ''} onChange={(e) => setForm({ ...form, crop_id: Number(e.target.value) || undefined })}>
          <MenuItem value="">(empty)</MenuItem>{crops.map((c) => <MenuItem key={c.id} value={c.id}>{c.common_name}</MenuItem>)}</TextField>
        <NumField form={form} set={setForm} k="plants_per_m2" label="Plants" unit="/m²" />
        <Button variant="contained" onClick={apply}>Apply</Button>
      </Box>}
      <Box sx={{ overflowX: 'auto' }}>
        <Box component="table" sx={{ borderCollapse: 'collapse', fontSize: 12, '& td, & th': { border: '1px solid #e0e0e0', p: 0.5, textAlign: 'center', minWidth: 46 } }}>
          <thead><tr><th>Level</th>{racks.slice(0, 80).map((r) => <th key={r.id}>{r.rack_code}</th>)}</tr></thead>
          <tbody>{Array.from({ length: levels }, (_, i) => levels - i).map((lv) => (
            <tr key={lv}><th>{lv}</th>{racks.slice(0, 80).map((r) => {
              const s = r.shelves.find((x: any) => x.level_no === lv);
              return <Tooltip key={r.id} title={s ? `${s.crop_name || 'empty'} · ${Number(s.growing_area_m2)} m² · ${s.plant_capacity ?? '–'} plants` : ''}>
                <td style={{ background: s && s.crop_code ? colorOf(s.crop_code) : '#fafafa' }}>{s && s.crop_code ? s.crop_code.slice(0, 5) : ''}</td></Tooltip>;
            })}</tr>))}</tbody>
        </Box>
        {racks.length > 80 && <Typography variant="caption">Showing 80 of {racks.length} racks.</Typography>}
      </Box>
      <DataTable rows={structure.by_crop} cols={[{ key: 'crop', label: 'Crop' }, numCol('shelves', 'Shelves', 0), numCol('area_m2', 'Area m²', 1), numCol('plants', 'Plant capacity', 0)]} />
    </CardContent></Card>
  );
}

/** Production cycles (batches) of one facility. */
export function FacilityBatches({ type, facility, crops }: { type: FacilityType; facility: any; crops: any[] }) {
  const { can } = useAuth();
  const setStatus = async (b: any, status: string, reload: () => void) => {
    const body: any = { status };
    if (status === 'harvested' && !b.end_date) body.end_date = new Date().toISOString().slice(0, 10);
    try { await api(`/production-batches/${b.id}`, { method: 'PUT', body }); reload(); } catch (e) { window.alert(errorText(e)); }
  };
  return (
    <RecordManager title="Production cycles" perm="harvest.create" list={`/production-batches?facility_type=${type}&facility_id=${facility.id}`} create="/production-batches"
      remove={(r) => `/production-batches/${r.id}`} update={(r) => `/production-batches/${r.id}`} reloadKey={facility.id}
      fixed={{ facility_type: type, facility_id: facility.id }}
      fields={[{ k: 'batch_code', label: 'Batch code', required: true }, { k: 'crop_id', label: 'Crop', type: 'select', options: opts(crops, (c) => c.common_name) },
        { k: 'start_date', label: 'Start', type: 'date', required: true }, { k: 'end_date', label: 'End (planned or actual)', type: 'date' },
        { k: 'units_produced', label: 'Units produced', type: 'number' }, { k: 'unit', label: 'Unit', default: 'kg' }, { k: 'notes', label: 'Notes' }]}
      editFields={[{ k: 'end_date', label: 'End', type: 'date' }, { k: 'units_produced', label: 'Units produced', type: 'number' }, { k: 'unit', label: 'Unit' },
        { k: 'status', label: 'Status', type: 'select', required: true, options: ['planned', 'growing', 'harvested', 'cancelled'] }, { k: 'notes', label: 'Notes' }]}
      cols={[{ key: 'batch_code', label: 'Batch' }, { key: 'crop_name', label: 'Crop' }, dateCol('start_date', 'Start'), dateCol('end_date', 'End'),
        { key: 'days', label: 'Days', align: 'right', render: (b) => b.end_date ? Math.round((Date.parse(String(b.end_date).slice(0, 10)) - Date.parse(String(b.start_date).slice(0, 10))) / 864e5) : '–' },
        { key: 'status', label: 'Status' }, { key: 'units', label: 'Output', align: 'right', render: (b) => (b.units_produced != null ? `${Number(b.units_produced)} ${b.unit || ''}` : '–') }]}
      actions={(b, reload) => can('harvest.edit') ? <>
        {b.status === 'planned' && <Button size="small" onClick={() => setStatus(b, 'growing', reload)}>Start</Button>}
        {b.status === 'growing' && <Button size="small" onClick={() => setStatus(b, 'harvested', reload)}>Mark harvested</Button>}
      </> : null}
      note="Production schedule for this facility: plan cycles ahead, then mark them growing and harvested." />
  );
}

