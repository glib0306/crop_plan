import { Alert, Box, Button, Card, CardContent, Grid, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import dynamic from 'next/dynamic';
import React, { useEffect, useMemo, useState } from 'react';
import { LayoutDocument } from '../../shared/layout';
import LayoutCanvas2D from '../components/LayoutCanvas2D';
import EnvironmentPanel, { SubjectType } from '../components/EnvironmentPanel';
import NutrientSolutionPanel from '../components/NutrientSolutionPanel';
import { EnvironmentalZones, FacilityBatches, GreenhouseZones, LightingPanel, ShelfAssignment } from '../components/FacilityPanels';
import OrchardPanel from '../components/OrchardPanel';
import { DataTable, ErrorNote, KeyValues, NumField, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';

const Layout3D = dynamic(() => import('../components/Layout3D'), { ssr: false });

type Kind = 'greenhouses' | 'hydroponics' | 'vertical-farms' | 'aquaponics';
const SUBJECT: Record<Kind, SubjectType> = { greenhouses: 'greenhouse', hydroponics: 'hydroponic_system', aquaponics: 'aquaponic_system', 'vertical-farms': 'vertical_facility' };
const CONFIG: Record<Kind, { title: string; create: any; layout: any; createFields: [string, string, string?][]; layoutFields: [string, string, string?][] }> = {
  greenhouses: {
    title: 'Greenhouse / polyhouse', create: { structure_type: 'greenhouse', length_m: 40, width_m: 9.6, gutter_height_m: 4 },
    createFields: [['length_m', 'Length', 'm'], ['width_m', 'Width', 'm'], ['gutter_height_m', 'Gutter height', 'm']],
    layout: { bed_width: 1.0, path_width: 0.6, end_walkway: 1.2, side_clearance: 0.3, row_spacing: 0.5, plant_spacing: 0.4 },
    layoutFields: [['bed_width', 'Bed width', 'm'], ['path_width', 'Path width', 'm'], ['end_walkway', 'End walkway', 'm'], ['side_clearance', 'Side clearance', 'm'], ['row_spacing', 'Row spacing', 'm'], ['plant_spacing', 'Plant spacing', 'm']],
  },
  hydroponics: {
    title: 'Hydroponic system', create: { system_type: 'nft', reservoir_volume_l: 1000, target_ph_min: 5.5, target_ph_max: 6.5, target_ec_min: 1.2, target_ec_max: 2.0 },
    createFields: [['reservoir_volume_l', 'Reservoir', 'L'], ['flow_rate_l_min', 'Pump flow', 'L/min'], ['target_ph_min', 'pH min'], ['target_ph_max', 'pH max'], ['target_ec_min', 'EC min', 'mS/cm'], ['target_ec_max', 'EC max', 'mS/cm']],
    layout: { area_length: 12, area_width: 6, channel_spacing: 0.25, hole_spacing: 0.2, channel_width: 0.1, slope_pct: 2, end_clearance: 0.5 },
    layoutFields: [['area_length', 'Area length', 'm'], ['area_width', 'Area width', 'm'], ['channel_spacing', 'Channel spacing', 'm'], ['hole_spacing', 'Hole spacing', 'm'], ['slope_pct', 'Slope', '%'], ['end_clearance', 'End clearance', 'm']],
  },
  aquaponics: {
    title: 'Aquaponic system', create: { fish_tank_volume_l: 2000, stocking_kg_m3: 20, fish_species: 'tilapia', filtration: 'swirl_biofilter' },
    createFields: [['fish_tank_volume_l', 'Fish tank', 'L'], ['stocking_kg_m3', 'Stocking density', 'kg/m³']],
    layout: { feeding_rate_pct: 1.5, crop_type: 'leafy', bed_width: 1.2, bed_length: 6, path_width: 0.8, pump_flow_l_h: 2000 },
    layoutFields: [['feeding_rate_pct', 'Feeding rate', '% biomass/day'], ['bed_width', 'Bed width', 'm'], ['bed_length', 'Bed length', 'm'], ['path_width', 'Path width', 'm'], ['pump_flow_l_h', 'Pump flow', 'L/h']],
  },
  'vertical-farms': {
    title: 'Vertical farm', create: { length_m: 20, width_m: 10, height_m: 4 },
    createFields: [['length_m', 'Length', 'm'], ['width_m', 'Width', 'm'], ['height_m', 'Clear height', 'm']],
    layout: { rack_length: 2.4, rack_depth: 0.6, aisle_width: 1.2, shelf_pitch: 0.5, bottom_clearance: 0.3, top_clearance: 0.6, perimeter_clearance: 1, plants_per_m2: 25 },
    layoutFields: [['rack_length', 'Rack length', 'm'], ['rack_depth', 'Rack depth', 'm'], ['aisle_width', 'Aisle', 'm'], ['shelf_pitch', 'Shelf pitch', 'm'], ['perimeter_clearance', 'Perimeter clearance', 'm'], ['plants_per_m2', 'Plants per m²']],
  },
};

export default function Facilities() {
  const [tab, setTab] = useState<Kind | 'orchards' | 'zones'>('greenhouses');
  return (
    <>
      <PageHeader title="Controlled-environment & special systems" subtitle="Design greenhouses (FR-013), hydroponics (FR-014), aquaponics (FR-015), vertical farms (FR-016) and orchards (FR-017), with capacity calculations." />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable">
        <Tab value="greenhouses" label="Greenhouses" /><Tab value="hydroponics" label="Hydroponics" /><Tab value="aquaponics" label="Aquaponics" />
        <Tab value="vertical-farms" label="Vertical farms" /><Tab value="orchards" label="Orchards" /><Tab value="zones" label="Environmental zones" />
      </Tabs>
      {tab === 'orchards' ? <OrchardPanel /> : tab === 'zones' ? <EnvironmentalZones /> : <Structures kind={tab} />}
    </>
  );
}

function Structures({ kind }: { kind: Kind }) {
  const cfg = CONFIG[kind];
  const [farms, setFarms] = useState<any[]>([]);
  const [crops, setCrops] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [createForm, setCreateForm] = useState<any>(cfg.create);
  const [layoutForm, setLayoutForm] = useState<any>(cfg.layout);
  const [selected, setSelected] = useState<any>(null);
  const [result, setResult] = useState<{ document: LayoutDocument; capacity: any; warnings?: string[] } | null>(null);
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [structure, setStructure] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  /** Show what was last generated and saved for the selected structure. */
  const loadStructure = (sel: any) => {
    setStructure(null);
    if (!sel) return;
    if (kind === 'aquaponics') {
      try { if (sel.layout_geojson) setResult({ document: JSON.parse(sel.layout_geojson), capacity: { grow_bed_area_m2: sel.grow_bed_area_m2 != null ? Number(sel.grow_bed_area_m2) : null, saved: 'last generated layout' } }); } catch { /* ignore a bad stored layout */ }
      return;
    }
    api(`/${kind}/${sel.id}/structure`).then((s) => {
      setStructure(s);
      if (s.document) setResult((r) => r || { document: s.document, capacity: { ...(s.capacity || {}), saved: 'stored structure' }, warnings: s.warnings });
    }).catch((e) => setError(errorText(e)));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadStructure(selected); }, [selected && selected.id, kind]);

  const load = () => api(`/${kind}?limit=200`).then(setItems).catch((e) => setError(errorText(e)));
  useEffect(() => {
    setCreateForm(CONFIG[kind].create); setLayoutForm(CONFIG[kind].layout); setSelected(null); setResult(null); load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);
  useEffect(() => { api('/farms?limit=200').then(setFarms).catch(() => undefined); api('/crops?limit=500').then(setCrops).catch(() => undefined); }, []);
  const cropColors = useMemo(() => Object.fromEntries(crops.map((c) => [c.code, c.color_hex || '#8BC34A'])), [crops]);

  const create = async () => {
    setError(null);
    try { const r = await api(`/${kind}`, { body: createForm }); await load(); setSelected(r); } catch (e) { setError(errorText(e)); }
  };
  const generate = async () => {
    if (!selected) return;
    setError(null);
    try { setResult(await api(`/${kind}/${selected.id}/layout`, { body: layoutForm })); if (kind !== 'aquaponics') api(`/${kind}/${selected.id}/structure`).then(setStructure).catch(() => undefined); else load(); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <ErrorNote error={error} />
      <Grid container spacing={2}>
        <Grid item xs={12} md={4}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>New {cfg.title.toLowerCase()}</Typography>
            <TextField select size="small" label="Farm" value={createForm.farm_id || ''} onChange={(e) => setCreateForm({ ...createForm, farm_id: Number(e.target.value) })}>
              {farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}
            </TextField>
            <TextField size="small" label="Name" value={createForm.name || ''} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
            {kind === 'greenhouses' && <TextField select size="small" label="Structure" value={createForm.structure_type} onChange={(e) => setCreateForm({ ...createForm, structure_type: e.target.value })}>
              {['greenhouse', 'polyhouse', 'shade_net', 'tunnel'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>}
            {kind === 'hydroponics' && <TextField select size="small" label="System" value={createForm.system_type} onChange={(e) => setCreateForm({ ...createForm, system_type: e.target.value })}>
              {[['nft', 'Nutrient Film Technique'], ['dwc', 'Deep Water Culture'], ['drip', 'Drip'], ['ebb_flow', 'Ebb and Flow'], ['vertical', 'Vertical'], ['aeroponic', 'Aeroponic']].map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField>}
            {kind === 'aquaponics' && <TextField size="small" label="Fish species" value={createForm.fish_species || ''} onChange={(e) => setCreateForm({ ...createForm, fish_species: e.target.value })} />}
            {kind === 'aquaponics' && <TextField select size="small" label="Filtration" value={createForm.filtration || 'swirl_biofilter'} onChange={(e) => setCreateForm({ ...createForm, filtration: e.target.value })}>
              {[['swirl_biofilter', 'Swirl filter + biofilter'], ['drum_mbbr', 'Drum filter + MBBR'], ['settling_tank', 'Settling tank + biofilter'], ['media_bed', 'Media beds only (low density)']].map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField>}
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
              {cfg.createFields.map(([k, l, u]) => <NumField key={k} form={createForm} set={setCreateForm} k={k} label={l} unit={u} />)}
            </Box>
            <Button variant="contained" onClick={create}>Create</Button>
          </CardContent></Card>
          <Card variant="outlined" sx={{ mt: 2 }}>
            <DataTable rows={items} onRowClick={(r) => { setSelected(r); setResult(null); }} empty="None yet."
              cols={[{ key: 'name', label: 'Name', render: (r) => <b style={{ color: selected && selected.id === r.id ? '#2E7D32' : undefined }}>{r.name}</b> },
                { key: 'type', label: 'Type', render: (r) => r.structure_type || r.system_type || (r.fish_tank_volume_l ? `${Number(r.fish_tank_volume_l)} L tank` : `${r.length_m}×${r.width_m}×${r.height_m} m`) }]} />
          </Card>
        </Grid>
        <Grid item xs={12} md={8}>
          {!selected ? <Alert severity="info">Create or select a {cfg.title.toLowerCase()} to generate its layout and log environment readings.</Alert> : <>
            <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Layout generator: {selected.name}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 1 }}>
                {cfg.layoutFields.map(([k, l, u]) => <NumField key={k} form={layoutForm} set={setLayoutForm} k={k} label={l} unit={u} />)}
                <TextField select size="small" label="Crop" value={layoutForm.crop_code || ''} onChange={(e) => setLayoutForm({ ...layoutForm, crop_code: e.target.value || undefined })}>
                  <MenuItem value="">(none)</MenuItem>{crops.map((c) => <MenuItem key={c.code} value={c.code}>{c.common_name}</MenuItem>)}
                </TextField>
                {kind === 'aquaponics' && <TextField select size="small" label="Crop type" value={layoutForm.crop_type} onChange={(e) => setLayoutForm({ ...layoutForm, crop_type: e.target.value })}>
                  <MenuItem value="leafy">leafy greens (40–50 g feed/m²/day)</MenuItem><MenuItem value="fruiting">fruiting (50–80 g feed/m²/day)</MenuItem></TextField>}
                {kind === 'greenhouses' && <TextField select size="small" label="Bed orientation" value={layoutForm.orientation || 'lengthwise'} onChange={(e) => setLayoutForm({ ...layoutForm, orientation: e.target.value })}>
                  <MenuItem value="lengthwise">lengthwise</MenuItem><MenuItem value="crosswise">crosswise</MenuItem></TextField>}
              </Box>
              <Stack direction="row" spacing={1}><Button variant="contained" onClick={generate}>Generate &amp; save structure</Button>
                {result && <Button onClick={() => setView(view === '2d' ? '3d' : '2d')}>Show {view === '2d' ? '3D' : '2D'}</Button>}</Stack>
            </CardContent></Card>
            {result && <Grid container spacing={2} sx={{ mt: 0 }}>
              <Grid item xs={12} lg={8}><Card variant="outlined" sx={{ height: 460 }}>
                {view === '2d'
                  ? <LayoutCanvas2D doc={result.document} selected={null} tool="select" snap={false} cropColors={cropColors} issuesFor={new Set()} showPlants onSelect={() => undefined} onChange={() => undefined} onAdd={() => undefined} />
                  : <Layout3D doc={result.document} cropColors={cropColors} />}
              </Card></Grid>
              <Grid item xs={12} lg={4}><Card variant="outlined"><CardContent>
                <Typography variant="subtitle2">Capacity</Typography>
                <KeyValues data={result.capacity} />
                {(result.warnings || []).map((w) => <Alert key={w} severity="warning" sx={{ mt: 1, py: 0 }}>{w}</Alert>)}
              </CardContent></Card></Grid>
            </Grid>}
            {kind === 'hydroponics' && structure && structure.channels && structure.channels.length > 0 && <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
              <Typography variant="subtitle2">Saved channels</Typography>
              {(structure.warnings || []).map((w: string) => <Alert key={w} severity="warning" sx={{ my: 0.5, py: 0 }}>{w}</Alert>)}
              <KeyValues data={structure.capacity} />
              <DataTable rows={structure.channels} cols={[{ key: 'channel_no', label: 'Channel' }, { key: 'length_m', label: 'Length m' }, { key: 'hole_spacing_m', label: 'Hole spacing m' },
                { key: 'slope_pct', label: 'Slope %' }, { key: 'plant_sites', label: 'Sites' }, { key: 'crop_name', label: 'Crop' }]} />
            </CardContent></Card>}
            {kind === 'greenhouses' && <><GreenhouseZones greenhouse={selected} />
              <Button size="small" onClick={() => { setResult(null); loadStructure(selected); }}>Redraw with zones</Button>
              <LightingPanel kind="greenhouses" facility={selected} structure={structure} /></>}
            {kind === 'vertical-farms' && <><ShelfAssignment facility={selected} structure={structure} crops={crops} onSaved={() => api(`/vertical-farms/${selected.id}/structure`).then(setStructure).catch(() => undefined)} />
              <LightingPanel kind="vertical-farms" facility={selected} structure={structure} /></>}
            <Box sx={{ mt: 2 }}><FacilityBatches type={SUBJECT[kind]} facility={selected} crops={crops} /></Box>
            {(kind === 'hydroponics' || kind === 'vertical-farms' || kind === 'aquaponics') &&
              <NutrientSolutionPanel key={`${kind}-${selected.id}`} subjectType={kind === 'hydroponics' ? 'hydroponic_system' : kind === 'vertical-farms' ? 'vertical_facility' : 'aquaponic_system'} subject={selected} />}
            <EnvironmentPanel subjectType={SUBJECT[kind]} subjectId={selected.id} name={selected.name} />
          </>}
        </Grid>
      </Grid>
    </>
  );
}
