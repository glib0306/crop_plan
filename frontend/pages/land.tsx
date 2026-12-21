import LandscapeIcon from '@mui/icons-material/Landscape';
import MapIcon from '@mui/icons-material/Map';
import StraightenIcon from '@mui/icons-material/Straighten';
import TerrainIcon from '@mui/icons-material/Terrain';
import { Alert, Box, Button, Card, CardContent, Checkbox, FormControlLabel, Grid, MenuItem, Tab, Tabs, TextField, Typography } from '@mui/material';
import dynamic from 'next/dynamic';
import React, { useEffect, useState } from 'react';
import { emptyLayout, LayoutDocument } from '../../shared/layout';
import { numCol, opts, Picker, RecordManager, useFarmsAndAllocations } from '../components/records';
import { DataTable, ErrorNote, KeyValues, NumField, PageHeader, Stat, statGrid } from '../components/ui';
import { api, errorText, fileToBase64, fmt } from '../lib/api';
import { useAuth } from '../lib/auth';

const Layout3D = dynamic(() => import('../components/Layout3D'), { ssr: false });

export default function Land() {
  const { can, units } = useAuth();
  const { farmOpts } = useFarmsAndAllocations();
  const [tab, setTab] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [parcels, setParcels] = useState<any[] | null>(null);

  return (
    <>
      <PageHeader title="Land, terrain & plots" subtitle="Land parcels (FR-003), elevation and slope analysis from a local DEM, and automatic plot subdivision of fields (FR-004)." />
      <ErrorNote error={error} />
      {parcels && <Box sx={statGrid}>
        <Stat label="Land parcels" value={fmt.num(parcels.length)} icon={<MapIcon />} />
        <Stat label="Parcel area" value={fmt.area(parcels.reduce((s, r) => s + Number(r.area_m2 || 0), 0), units)} icon={<StraightenIcon />} tone="teal" />
        <Stat label="Terrain analysed" value={fmt.num(parcels.filter((r) => r.mean_slope_pct != null).length)} hint="Slope and elevation from a DEM" icon={<TerrainIcon />} tone="blue" />
        <Stat label="Owned / leased" value={`${fmt.num(parcels.filter((r) => r.ownership === 'owned').length)} / ${fmt.num(parcels.filter((r) => r.ownership === 'leased').length)}`} icon={<LandscapeIcon />} tone="amber" />
      </Box>}
      <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 2 }}><Tab label="Parcels" /><Tab label="Terrain" /><Tab label="Plot subdivision" /></Tabs>
      {tab === 0 && <RecordManager title="Land parcels" perm="land.create" onRows={setParcels} list="/land-parcels?limit=500" create="/land-parcels" remove={(r) => `/land-parcels/${r.id}`}
        note="Area is computed from the boundary when one is drawn on the farm map; otherwise enter it here. Slope and elevation are filled by terrain analysis."
        fields={[{ k: 'farm_id', label: 'Farm', type: 'select', options: farmOpts, required: true }, { k: 'parcel_number', label: 'Parcel no.', required: true },
          { k: 'land_use', label: 'Land use' }, { k: 'ownership', label: 'Ownership', type: 'select', options: ['owned', 'leased', 'communal', 'other'] },
          { k: 'area_m2', label: 'Area', type: 'number', unit: 'm²' }, { k: 'suitability_class', label: 'Suitability class' }]}
        cols={[{ key: 'parcel_number', label: 'Parcel' }, { key: 'land_use', label: 'Use' }, { key: 'ownership', label: 'Ownership' },
          { key: 'area_m2', label: 'Area', align: 'right', render: (r) => fmt.area(r.area_m2, units) }, numCol('mean_elevation_m', 'Elev. m', 1),
          numCol('mean_slope_pct', 'Slope %', 1), numCol('aspect_deg', 'Aspect °', 0), { key: 'suitability_class', label: 'Class' }]} />}
      {tab === 1 && <Terrain farmOpts={farmOpts} canSave={can('land.import')} canEditLayouts={can('layouts.edit')} setError={setError} />}
      {tab === 2 && <Subdivide farmOpts={farmOpts} canSave={can('fields.create')} setError={setError} />}
    </>
  );
}

function Terrain({ farmOpts, canSave, canEditLayouts, setError }: { farmOpts: any[]; canSave: boolean; canEditLayouts: boolean; setError: (e: string | null) => void }) {
  const [asc, setAsc] = useState('');
  const [tif, setTif] = useState('');
  const [srcCrs, setSrcCrs] = useState('');
  const [fileName, setFileName] = useState('');
  const [form, setForm] = useState<any>({ max_side: 64 });
  const [parcels, setParcels] = useState<any[]>([]);
  const [layouts, setLayouts] = useState<any[]>([]);
  const [layoutId, setLayoutId] = useState<number | null>(null);
  const [out, setOut] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    setParcels([]); setLayouts([]);
    if (form.farm_id) {
      api(`/land-parcels?farm_id=${form.farm_id}&limit=500`).then(setParcels).catch(() => undefined);
      api(`/layouts?farm_id=${form.farm_id}`).then(setLayouts).catch(() => undefined);
    }
  }, [form.farm_id]);

  const analyze = async (save: boolean) => {
    setError(null); setMsg(null);
    try {
      const body: any = { ...(tif ? { geotiff_base64: tif, source_crs: srcCrs.trim() || undefined } : { asc }), cellsize_m: form.cellsize_m, max_side: form.max_side, name: fileName || 'DEM' };
      if (save) { body.farm_id = form.farm_id; body.parcel_id = form.parcel_id; }
      const r = await api('/land-parcels/terrain/analyze', { body });
      setOut(r);
      if (r.saved) setMsg(`Saved as terrain surface #${r.saved.terrain_surface_id}${form.parcel_id ? '; parcel slope and elevation updated' : ''}.`);
    } catch (e) { setError(errorText(e)); }
  };

  /** Attach the downsampled grid to a layout as a NEW version (approved layouts revert to draft, never overwritten). */
  const attach = async () => {
    if (!layoutId || !out) return;
    setError(null); setMsg(null);
    try {
      const l = await api(`/layouts/${layoutId}`);
      const doc: LayoutDocument = { ...(l.document || emptyLayout()), terrain: out.layout_terrain };
      const r = await api(`/layouts/${layoutId}/versions`, { body: { document: doc, comment: `terrain attached (${out.layout_terrain.nx}×${out.layout_terrain.ny}, ${out.layout_terrain.cell} m cells)` } });
      setMsg(`Layout saved as version ${r.version_no}. Open it in the layout designer and switch to 3D.`);
    } catch (e) { setError(errorText(e)); }
  };

  const t = out && out.layout_terrain;
  const preview: LayoutDocument | null = t ? { ...emptyLayout((t.nx - 1) * t.cell, (t.ny - 1) * t.cell), terrain: t } : null;

  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={4}>
        <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Elevation grid (ESRI ASCII .asc or GeoTIFF)</Typography>
          <Typography variant="body2" color="text.secondary">The file is read in the browser and sent to the local server only. Slope uses Horn's method; give the cell size in metres if the grid is in degrees. GeoTIFFs in a projected CRS (e.g. UTM) give metres directly; geographic ones are converted at the grid centre.</Typography>
          <Button variant="outlined" component="label">{fileName || 'Choose .asc / .tif file'}<input hidden type="file" accept=".asc,.txt,.tif,.tiff" onChange={(e) => {
            const f = e.target.files && e.target.files[0];
            e.target.value = '';
            if (!f) return;
            const isTif = /\.tiff?$/i.test(f.name);
            if (f.size > (isTif ? 18_000_000 : 25_000_000)) { setError(`file is larger than ${isTif ? 18 : 25} MB`); return; }
            setError(null); setOut(null); setFileName(f.name); setAsc(''); setTif('');
            if (isTif) fileToBase64(f).then(setTif).catch((x) => setError(errorText(x)));
            else f.text().then(setAsc);
          }} /></Button>
          {tif && <TextField size="small" label="Source CRS (only if the GeoTIFF has none)" placeholder="e.g. EPSG:32636" value={srcCrs} onChange={(e) => setSrcCrs(e.target.value)} />}
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            <NumField form={form} set={setForm} k="cellsize_m" label="Cell size" unit="m" />
            <NumField form={form} set={setForm} k="max_side" label="3D grid max side" />
          </Box>
          <Button variant="contained" disabled={!asc && !tif} onClick={() => analyze(false)}>Analyse</Button>
          {canSave && <>
            <TextField select size="small" label="Farm" value={form.farm_id || ''} onChange={(e) => setForm({ ...form, farm_id: Number(e.target.value) || undefined, parcel_id: undefined })}>
              {farmOpts.map((f) => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}</TextField>
            <TextField select size="small" label="Update parcel (optional)" value={form.parcel_id || ''} onChange={(e) => setForm({ ...form, parcel_id: Number(e.target.value) || undefined })}>
              <MenuItem value="">(none)</MenuItem>{parcels.map((p) => <MenuItem key={p.id} value={p.id}>{p.parcel_number}</MenuItem>)}</TextField>
            <Button variant="outlined" disabled={(!asc && !tif) || !form.farm_id} onClick={() => analyze(true)}>Analyse and save to farm</Button>
          </>}
          {msg && <Alert severity="success">{msg}</Alert>}
        </CardContent></Card>
      </Grid>
      <Grid item xs={12} md={8}>
        {out && out.warnings && out.warnings.length > 0 && <Alert severity="warning" sx={{ mb: 2 }}>{out.warnings.join(' ')}</Alert>}
        {out && <>
          <Card variant="outlined" sx={{ mb: 2 }}><CardContent>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}><KeyValues data={{ ...out.stats, slope_class_pct: undefined }} /></Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="subtitle2">Slope classes (% of area)</Typography>
                <DataTable rows={Object.entries(out.stats.slope_class_pct).map(([k, v]) => ({ k: k.replace(/_/g, ' ').replace(/(\d+) (\d+)/, '$1–$2%').replace(' plus', '+ %'), v }))}
                  cols={[{ key: 'k', label: 'Class' }, numCol('v', '%', 1)]} />
              </Grid>
            </Grid>
          </CardContent></Card>
          {preview && <Card variant="outlined" sx={{ height: 420, mb: 2 }}><Layout3D doc={preview} cropColors={{}} /></Card>}
          {canEditLayouts && <Card variant="outlined"><CardContent sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            <Picker label="Attach terrain to layout" value={layoutId} onChange={(v) => setLayoutId(v ? Number(v) : null)} options={opts(layouts, (l) => `${l.name} (${l.status})`)} />
            <Button variant="contained" disabled={!layoutId} onClick={attach} sx={{ mb: 2 }}>Save as new layout version</Button>
            {!form.farm_id && <Typography variant="caption" color="text.secondary" sx={{ mb: 2 }}>Choose a farm to list its layouts. The grid origin is placed at the layout's (0, 0).</Typography>}
          </CardContent></Card>}
        </>}
      </Grid>
    </Grid>
  );
}

function Subdivide({ farmOpts, canSave, setError }: { farmOpts: any[]; canSave: boolean; setError: (e: string | null) => void }) {
  const [farm, setFarm] = useState<number | null>(null);
  const [fields, setFields] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ rows: 2, cols: 3, angle_deg: 0 });
  const [out, setOut] = useState<any>(null);
  const [existing, setExisting] = useState<any[]>([]);
  const [replace, setReplace] = useState(false);

  useEffect(() => { setFields([]); if (farm) api(`/farms/${farm}/fields`).then(setFields).catch(() => undefined); }, [farm]);
  const loadExisting = () => { if (form.field_id) api(`/plots?field_id=${form.field_id}&limit=500`).then(setExisting).catch(() => setExisting([])); else setExisting([]); };
  useEffect(loadExisting, [form.field_id]);

  const run = async (save: boolean) => {
    setError(null);
    try {
      const r = await api('/plots/subdivide', { body: { ...form, save, replace: save && replace } });
      setOut(r);
      if (save) loadExisting();
    } catch (e) { setError(errorText(e)); }
  };

  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={4}>
        <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Split a field into plots</Typography>
          <Typography variant="body2" color="text.secondary">The field boundary is cut into a rows × columns grid (optionally rotated to follow the field). Each piece is clipped to the boundary, so edge plots can be smaller.</Typography>
          <Picker label="Farm" value={farm} onChange={(v) => setFarm(v ? Number(v) : null)} options={farmOpts} width={200} />
          <TextField select size="small" label="Field" value={form.field_id || ''} onChange={(e) => setForm({ ...form, field_id: Number(e.target.value) || undefined })}>
            {fields.map((f) => <MenuItem key={f.id} value={f.id}>{f.code} {f.name}</MenuItem>)}</TextField>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1 }}>
            <NumField form={form} set={setForm} k="rows" label="Rows" min={1} />
            <NumField form={form} set={setForm} k="cols" label="Columns" min={1} />
            <NumField form={form} set={setForm} k="angle_deg" label="Angle" unit="°" />
          </Box>
          <TextField size="small" label="Code prefix (default: field code-)" value={form.prefix || ''} onChange={(e) => setForm({ ...form, prefix: e.target.value || undefined })} />
          <Button variant="contained" disabled={!form.field_id} onClick={() => run(false)}>Preview</Button>
          {canSave && <>
            <FormControlLabel control={<Checkbox checked={replace} onChange={(e) => setReplace(e.target.checked)} />} label="Replace the field's existing plots" />
            <Button variant="outlined" disabled={!form.field_id || !out} onClick={() => run(true)}>Save plots</Button>
            <Typography variant="caption" color="text.secondary">Plots that already have crop allocations are never replaced.</Typography>
          </>}
        </CardContent></Card>
      </Grid>
      <Grid item xs={12} md={8}>
        {out && <Card variant="outlined" sx={{ mb: 2 }}><CardContent>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{out.saved ? 'Saved' : 'Preview'}: {out.plots.length} plots from {fmt.area(out.field_area_m2)}</Typography>
          <DataTable rows={out.plots} cols={[{ key: 'code', label: 'Code' }, numCol('row', 'Row', 0), numCol('col', 'Col', 0), numCol('area_m2', 'Area m²', 1)]} />
        </CardContent></Card>}
        {form.field_id && <Card variant="outlined"><CardContent>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Existing plots</Typography>
          <DataTable rows={existing} cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, numCol('area_m2', 'Area m²', 1), { key: 'status', label: 'Status' }]} />
        </CardContent></Card>}
      </Grid>
    </Grid>
  );
}
