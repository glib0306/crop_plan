import DeleteIcon from '@mui/icons-material/DeleteOutline';
import LayersIcon from '@mui/icons-material/Layers';
import PlaceIcon from '@mui/icons-material/Place';
import SatelliteAltIcon from '@mui/icons-material/SatelliteAlt';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { Alert, Box, Button, Card, CardContent, Grid, IconButton, MenuItem, Slider, Switch, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { numCol } from '../components/records';
import { DataTable, ErrorNote, PageHeader, Stat, statGrid } from '../components/ui';
import { api, download, errorText, fileToBase64, fmt } from '../lib/api';
import { useAuth } from '../lib/auth';

const MAX_BYTES = 18_000_000;

/** Common choices; any supported EPSG code can be typed. */
const CRS_CHOICES = ['', 'EPSG:4326', 'EPSG:3857', ...Array.from({ length: 60 }, (_, i) => `EPSG:${32601 + i}`), ...Array.from({ length: 60 }, (_, i) => `EPSG:${32701 + i}`)];
const crsLabel = (c: string) => {
  if (!c) return '(from the file)';
  const n = Number(c.slice(5));
  if (n === 4326) return 'EPSG:4326 · WGS 84 lon/lat';
  if (n === 3857) return 'EPSG:3857 · Web Mercator';
  if (n > 32600 && n < 32661) return `${c} · WGS 84 / UTM ${n - 32600}N`;
  if (n > 32700 && n < 32761) return `${c} · WGS 84 / UTM ${n - 32700}S`;
  return c;
};

function kindOf(name: string) {
  if (/\.(tif|tiff)$/i.test(name)) return 'raster';
  if (/\.kmz$/i.test(name)) return 'KMZ';
  if (/\.zip$/i.test(name)) return 'shapefile (zip)';
  if (/\.kml$/i.test(name)) return 'KML';
  return 'GeoJSON';
}

export default function Gis() {
  const { can } = useAuth();
  const [layers, setLayers] = useState<any[]>([]);
  const [farms, setFarms] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ source_crs: '' });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => api('/gis/layers').then(setLayers).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); api('/farms?limit=200').then(setFarms).catch(() => undefined); }, []);

  const pick = (f: File | undefined) => {
    setError(null); setMsg(null);
    if (!f) return;
    if (f.size > MAX_BYTES) { setError('file is larger than 18 MB'); return; }
    setFile(f);
    if (!form.layer_name) setForm({ ...form, layer_name: f.name.replace(/\.[^.]+$/, '') });
  };

  const doImport = async () => {
    if (!file) return;
    setError(null); setMsg(null); setBusy(true);
    try {
      const data_base64 = await fileToBase64(file);
      const src = form.source_crs || undefined;
      let r: any;
      if (kindOf(file.name) === 'raster') {
        r = await api('/gis/rasters', { body: { name: form.layer_name, farm_id: form.farm_id, data_base64, source_crs: src } });
        setMsg(`Raster imported as layer #${r.layer_id} (${r.width} × ${r.height} px, ${r.crs}, shown as ${r.kind === 'dem' ? 'shaded elevation' : 'image'}).`);
      } else {
        r = await api('/gis/import-file', { body: { layer_name: form.layer_name, farm_id: form.farm_id, filename: file.name, data_base64, source_crs: src } });
        setMsg(`Imported ${r.imported} feature(s) from ${r.format} as layer #${r.layer_id}${r.reprojected_from ? `, converted from ${r.reprojected_from} to WGS 84` : ''}.${r.note ? ' ' + r.note + '.' : ''}${r.skipped_null_shapes ? ` ${r.skipped_null_shapes} empty shape(s) skipped.` : ''}`);
      }
      setFile(null); setForm({ farm_id: form.farm_id, source_crs: '' });
      load();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  const update = async (l: any, body: any) => {
    try { await api(`/gis/layers/${l.id}`, { method: 'PUT', body }); load(); } catch (e) { setError(errorText(e)); }
  };
  const del = async (l: any) => {
    if (!window.confirm(`Delete layer "${l.name}" and its data?`)) return;
    try { await api(`/gis/layers/${l.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); }
  };

  const base = (l: any) => String(l.name).replace(/[^A-Za-z0-9_-]+/g, '_') || 'layer';
  const vectors = layers.filter((l) => l.layer_type !== 'raster');
  const rasters = layers.filter((l) => l.layer_type === 'raster');
  const farmName = (id: number) => (farms.find((f) => f.id === id) || {}).name || '–';

  return (
    <>
      <PageHeader title="Map layers" subtitle="Local vector and raster layers (FR-005, FR-033). Every file is validated as a whole before anything is saved, and stored in WGS 84 for the map." />
      <Box sx={statGrid}>
        <Stat label="Vector layers" value={fmt.num(vectors.length)} icon={<LayersIcon />} />
        <Stat label="Map features" value={fmt.num(vectors.reduce((s, l) => s + Number(l.feature_count || 0), 0))} icon={<PlaceIcon />} tone="teal" />
        <Stat label="Raster layers" value={fmt.num(rasters.length)} hint="DEM or imagery" icon={<SatelliteAltIcon />} tone="blue" />
        <Stat label="Shown on map" value={fmt.num(layers.filter((l) => Number(l.is_visible)).length)} icon={<VisibilityIcon />} tone="amber" />
      </Box>
      <ErrorNote error={error} />
      {msg && <Alert severity="success" sx={{ mb: 2 }}>{msg}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={4}>
          {can('gis.import') && <Card variant="outlined" sx={{ mb: 2 }}><CardContent sx={{ display: 'grid', gap: 1.2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Import</Typography>
            <Button variant="outlined" component="label">{file ? `${file.name} (${kindOf(file.name)})` : 'Choose a file'}
              <input hidden type="file" accept=".geojson,.json,.kml,.kmz,.zip,.tif,.tiff" onChange={(e) => { pick(e.target.files ? e.target.files[0] : undefined); e.target.value = ''; }} /></Button>
            <Typography variant="caption" color="text.secondary">GeoJSON, KML, KMZ, shapefile (zip with .shp, .dbf, .prj) or GeoTIFF (elevation or imagery; LZW/Deflate/uncompressed).</Typography>
            <TextField size="small" label="Layer name" value={form.layer_name || ''} onChange={(e) => setForm({ ...form, layer_name: e.target.value })} />
            <TextField select size="small" label="Farm (optional)" value={form.farm_id || ''} onChange={(e) => setForm({ ...form, farm_id: Number(e.target.value) || undefined })}>
              <MenuItem value="">(none)</MenuItem>{farms.map((f) => <MenuItem key={f.id} value={f.id}>{f.name}</MenuItem>)}</TextField>
            <TextField select size="small" label="Source coordinate system" value={form.source_crs} onChange={(e) => setForm({ ...form, source_crs: e.target.value })}
              helperText="Leave as “from the file” unless the file has no .prj / CRS information. KML is always WGS 84." SelectProps={{ MenuProps: { PaperProps: { sx: { maxHeight: 360 } } } }}>
              {CRS_CHOICES.map((c) => <MenuItem key={c} value={c}>{crsLabel(c)}</MenuItem>)}</TextField>
            <Button variant="contained" disabled={!file || !form.layer_name || busy} onClick={doImport}>{busy ? 'Importing…' : 'Validate and import'}</Button>
          </CardContent></Card>}
          <CoordinateConverter setError={setError} />
        </Grid>
        <Grid item xs={12} md={8}>
          <Card variant="outlined" sx={{ mb: 2 }}><CardContent sx={{ pb: 0 }}><Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Vector layers</Typography></CardContent>
            <DataTable rows={vectors} empty="No vector layers yet." cols={[{ key: 'name', label: 'Layer' }, { key: 'farm_id', label: 'Farm', render: (l) => farmName(l.farm_id) },
              numCol('feature_count', 'Features', 0),
              { key: 'is_visible', label: 'On map', render: (l) => <Switch size="small" checked={!!Number(l.is_visible)} disabled={!can('gis.edit')} onChange={(e) => update(l, { is_visible: e.target.checked })} /> },
              { key: '_e', label: '', align: 'right', render: (l) => <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'flex-end' }}>
                {can('gis.export') && <><Button size="small" onClick={() => download(`/gis/layers/${l.id}/export?format=geojson`, `${base(l)}.geojson`).catch((e) => setError(errorText(e)))}>GeoJSON</Button>
                  <Button size="small" onClick={() => download(`/gis/layers/${l.id}/export?format=kml`, `${base(l)}.kml`).catch((e) => setError(errorText(e)))}>KML</Button></>}
                {can('gis.delete') && <IconButton size="small" aria-label="delete layer" onClick={() => del(l)}><DeleteIcon fontSize="small" /></IconButton>}
              </Box> }]} />
          </Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Raster layers</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Shown on the farm map as overlays. Elevation rasters can also be analysed for slope on the Land, terrain & plots page.</Typography>
            {rasters.length === 0 && <Typography variant="body2" color="text.secondary">No raster layers yet.</Typography>}
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 2 }}>
              {rasters.map((l) => {
                const st = JSON.parse(l.style || '{}');
                return (
                  <Card key={l.id} variant="outlined">
                    <Box sx={{ height: 150, bgcolor: '#eee', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <img src={`/api/v1/gis/layers/${l.id}/image`} alt={l.name} style={{ maxWidth: '100%', maxHeight: '100%' }} />
                    </Box>
                    <CardContent sx={{ py: 1 }}>
                      <Typography variant="subtitle2">{l.name}</Typography>
                      <Typography variant="caption" color="text.secondary" component="div">{l.crs} · {st.width} × {st.height} px · {st.kind === 'dem' ? `elevation ${st.stretch ? `${Math.round(st.stretch.min)}–${Math.round(st.stretch.max)}` : ''}` : 'image'} · {farmName(l.farm_id)}</Typography>
                      {st.note && <Typography variant="caption" color="warning.main" component="div">{st.note}</Typography>}
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Switch size="small" checked={!!Number(l.is_visible)} disabled={!can('gis.edit')} onChange={(e) => update(l, { is_visible: e.target.checked })} />
                        <Slider size="small" min={0.1} max={1} step={0.05} value={st.opacity || 0.75} disabled={!can('gis.edit')} aria-label="opacity"
                          onChangeCommitted={(_e, v) => update(l, { opacity: v as number })} />
                        {can('gis.delete') && <IconButton size="small" aria-label="delete raster" onClick={() => del(l)}><DeleteIcon fontSize="small" /></IconButton>}
                      </Box>
                    </CardContent>
                  </Card>
                );
              })}
            </Box>
          </CardContent></Card>
        </Grid>
      </Grid>
    </>
  );
}

function CoordinateConverter({ setError }: { setError: (e: string | null) => void }) {
  const [from, setFrom] = useState('EPSG:4326');
  const [to, setTo] = useState('EPSG:32636');
  const [text, setText] = useState('');
  const [out, setOut] = useState<any>(null);
  const run = async () => {
    setError(null);
    try {
      const coordinates = text.split(/\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(/[\s,;]+/).map(Number));
      setOut(await api('/gis/transform', { body: { from, to, coordinates } }));
    } catch (e) { setError(errorText(e)); }
  };
  const suggest = async () => {
    const first = text.split(/\n/).map((l) => l.trim()).filter(Boolean)[0];
    if (!first || from !== 'EPSG:4326') { setError('enter a longitude, latitude pair in EPSG:4326 first'); return; }
    const [lon, lat] = first.split(/[\s,;]+/).map(Number);
    try { const s = await api(`/gis/crs/suggest?lon=${lon}&lat=${lat}`); setTo(s.code); } catch (e) { setError(errorText(e)); }
  };
  const sel = (label: string, v: string, set: (v: string) => void) => (
    <TextField select size="small" label={label} value={v} onChange={(e) => set(e.target.value)} SelectProps={{ MenuProps: { PaperProps: { sx: { maxHeight: 360 } } } }}>
      {CRS_CHOICES.filter(Boolean).map((c) => <MenuItem key={c} value={c}>{crsLabel(c)}</MenuItem>)}</TextField>
  );
  return (
    <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Coordinate converter</Typography>
      {sel('From', from, setFrom)}
      {sel('To', to, setTo)}
      <TextField multiline minRows={3} size="small" label="x y (one point per line; lon lat for EPSG:4326)" value={text} onChange={(e) => setText(e.target.value)} />
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button variant="contained" onClick={run} disabled={!text.trim()}>Convert</Button>
        <Button onClick={suggest}>Suggest UTM zone</Button>
      </Box>
      {out && <Box component="pre" sx={{ m: 0, p: 1, bgcolor: '#f5f5f5', fontSize: 13, overflowX: 'auto' }}>{out.coordinates.map((c: number[]) => c.join(', ')).join('\n')}</Box>}
      {out && out.notes.map((n: string) => <Typography key={n} variant="caption" color="warning.main">{n}</Typography>)}
    </CardContent></Card>
  );
}
