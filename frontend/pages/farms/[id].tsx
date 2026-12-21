import { Alert, Box, Button, Card, CardContent, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, TextField, Typography } from '@mui/material';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/router';
import React, { useCallback, useEffect, useState } from 'react';
import FarmPhotos from '../../components/FarmPhotos';
import type { MapSelection } from '../../components/MapEditor';
import { DataTable, ErrorNote, KeyValues, PageHeader } from '../../components/ui';
import { api, errorText, fmt } from '../../lib/api';
import { useAuth } from '../../lib/auth';

const MapEditor = dynamic(() => import('../../components/MapEditor'), { ssr: false });

const FARM_TYPES = ['open_field', 'vegetable', 'greenhouse', 'polyhouse', 'hydroponic', 'aquaponic', 'vertical', 'rooftop', 'orchard', 'cereal', 'agroforestry', 'mixed', 'research'];
const OWNERSHIP = ['owned', 'leased', 'rented', 'communal', 'government', 'cooperative', 'research_station', 'other'];
const FIELD_STATUS = ['planned', 'fallow', 'prepared', 'planted', 'harvested', 'inactive'];
const FIELD_TYPES = ['open_field', 'raised_beds', 'orchard_block', 'greenhouse_bay', 'nursery', 'pasture', 'trial_plot', 'other'];

type SaveTarget = 'field' | 'boundary' | 'parcel' | 'replace_field' | 'feature';

export default function FarmDetail() {
  const { query, push } = useRouter();
  const id = query.id as string | undefined;
  const { can, units } = useAuth();
  const [farm, setFarm] = useState<any>(null);
  const [fields, setFields] = useState<any[]>([]);
  const [parcels, setParcels] = useState<any[]>([]);
  const [boundaries, setBoundaries] = useState<any[]>([]);
  const [shownVersion, setShownVersion] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [drawn, setDrawn] = useState<{ geometry: any; area?: any; length_m?: number } | null>(null);
  const [target, setTarget] = useState<SaveTarget>('field');
  const [saveForm, setSaveForm] = useState<any>({});
  const [layoutName, setLayoutName] = useState('');
  const [layers, setLayers] = useState<any[]>([]);
  const [layerFeatures, setLayerFeatures] = useState<any[]>([]);
  const [sel, setSel] = useState<MapSelection | null>(null);
  const [analysis, setAnalysis] = useState<any>(null);
  const [editFarm, setEditFarm] = useState<any>(null);
  const [editField, setEditField] = useState<any>(null);
  const [history, setHistory] = useState<any>(null);
  const [util, setUtil] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setFarm(await api(`/farms/${id}`));
      setFields(await api(`/farms/${id}/fields`));
      setBoundaries(await api<any[]>(`/farms/${id}/boundary`));
    } catch (e) { setError(errorText(e)); }
    api(`/land-parcels?farm_id=${id}&limit=500`).then(setParcels).catch(() => setParcels([]));
    api(`/farms/${id}/land-utilization`).then(setUtil).catch(() => setUtil(null));
    // imported or drawn GIS layers of this farm (optional: needs gis.view)
    try {
      const ls = await api<any[]>(`/gis/layers?farm_id=${id}`);
      setLayers(ls);
      const vec = ls.filter((l) => l.layer_type === 'vector' && Number(l.is_visible) && Number(l.feature_count) > 0).slice(0, 10);
      const fcs = await Promise.all(vec.map((l) => api<any>(`/gis/features?layer_id=${l.id}`).then((fc) => ({ layer: l, fc }))));
      setLayerFeatures(fcs.map(({ layer, fc }) => ({ id: `layer-${layer.id}`, name: layer.name, geometry: fc, color: '#1565C0', layerId: layer.id })));
    } catch { setLayers([]); setLayerFeatures([]); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (editFarm) api('/branches?limit=200').then(setBranches).catch(() => setBranches([])); }, [editFarm]);

  const openSave = (geometry: any, extra: any, defaultTarget: SaveTarget) => {
    setDrawn({ geometry, ...extra });
    setTarget(defaultTarget);
    setSaveForm({ layer_id: layers.find((l) => l.layer_type === 'vector') ? layers.find((l) => l.layer_type === 'vector').id : 'new' });
  };
  const onPolygon = async (ring: [number, number][]) => {
    try {
      const geometry = { type: 'Polygon', coordinates: [ring] };
      const area = await api('/gis/measure-area', { body: { geometry } });
      openSave(geometry, { area }, can('fields.create') ? 'field' : can('farms.edit') ? 'boundary' : 'feature');
    } catch (e) { setError(errorText(e)); }
  };
  const onLine = async (coords: [number, number][]) => {
    try {
      const geometry = { type: 'LineString', coordinates: coords };
      const m = await api('/gis/measure-distance', { body: { coordinates: coords } }).catch(() => null);
      openSave(geometry, { length_m: m ? m.total_m : undefined }, 'feature');
    } catch (e) { setError(errorText(e)); }
  };
  const onPoint = (p: [number, number]) => openSave({ type: 'Point', coordinates: p }, {}, 'feature');

  const saveDrawn = async () => {
    if (!drawn) return;
    setError(null);
    const g = drawn.geometry;
    try {
      if (target === 'boundary') await api(`/farms/${id}/boundary`, { method: 'PUT', body: { boundary: g, source: 'drawn' } });
      else if (target === 'field') await api(`/farms/${id}/fields`, { body: { code: saveForm.code, name: saveForm.name, unusable_area_m2: saveForm.unusable_area_m2, boundary: g } });
      else if (target === 'parcel') await api(`/land-parcels/${saveForm.parcel_id}`, { method: 'PUT', body: { boundary: g } });
      else if (target === 'replace_field') await api(`/farms/${id}/fields/${saveForm.field_id}`, { method: 'PUT', body: { boundary: g } });
      else {
        let layerId = saveForm.layer_id;
        if (layerId === 'new' || !layerId) layerId = (await api('/gis/layers', { body: { name: saveForm.layer_name || 'Farm features', farm_id: Number(id) } })).id;
        await api('/gis/features', { body: { layer_id: Number(layerId), name: saveForm.name, geometry: g, properties: saveForm.description ? { description: saveForm.description } : undefined } });
      }
      setDrawn(null); setSaveForm({});
      setMsg('Saved.');
      load();
    } catch (e) { setError(errorText(e)); }
  };

  const newLayout = async (fieldId?: number) => {
    try {
      const l = await api('/layouts', { body: { farm_id: Number(id), field_id: fieldId, name: layoutName || `Layout ${new Date().toISOString().slice(0, 10)}` } });
      push(`/layouts/${l.layout.id}`);
    } catch (e) { setError(errorText(e)); }
  };

  const saveFarm = async () => {
    setError(null);
    const f = editFarm;
    const body: any = {};
    for (const k of ['name', 'farm_type', 'owner_name', 'ownership_type', 'address', 'status', 'description']) body[k] = f[k] === '' ? null : f[k];
    for (const k of ['latitude', 'longitude', 'elevation_m', 'branch_id']) body[k] = f[k] === '' || f[k] == null ? null : Number(f[k]);
    try { await api(`/farms/${id}`, { method: 'PUT', body }); setEditFarm(null); load(); } catch (e) { setError(errorText(e)); }
  };
  const saveField = async () => {
    setError(null);
    const f = editField;
    const body: any = { code: f.code, name: f.name, field_type: f.field_type || null, status: f.status,
      parcel_id: f.parcel_id ? Number(f.parcel_id) : null, parent_field_id: f.parent_field_id ? Number(f.parent_field_id) : null,
      unusable_area_m2: f.unusable_area_m2 === '' || f.unusable_area_m2 == null ? 0 : Number(f.unusable_area_m2) };
    if (!f.boundary_geojson && f.area_m2 !== '') body.area_m2 = Number(f.area_m2);
    try { await api(`/farms/${id}/fields/${f.id}`, { method: 'PUT', body }); setEditField(null); load(); } catch (e) { setError(errorText(e)); }
  };
  const showHistory = async (f: any) => {
    try { setHistory(await api(`/farms/${id}/fields/${f.id}/history`)); } catch (e) { setError(errorText(e)); }
  };

  // spatial analysis on the selected feature
  const runAnalysis = async (operation: 'within' | 'nearest') => {
    if (!sel) return;
    setAnalysis(null);
    const g = sel.feature.geometry;
    try {
      setAnalysis(await api('/gis/analysis', { body: operation === 'within'
        ? { operation, geometry: g, layer_id: saveForm.analysis_layer || undefined }
        : { operation, point: [sel.latlng[1], sel.latlng[0]], layer_id: saveForm.analysis_layer || undefined, limit: 8 } }));
    } catch (e) { setError(errorText(e)); }
  };
  const renameFeature = async () => {
    if (!sel || !sel.feature.id) return;
    const name = window.prompt('Feature name', sel.feature.properties && sel.feature.properties.name || '');
    if (name == null) return;
    try { await api(`/gis/features/${sel.feature.id}`, { method: 'PUT', body: { name } }); setSel(null); load(); } catch (e) { setError(errorText(e)); }
  };
  const deleteFeature = async () => {
    if (!sel || !sel.feature.id || !window.confirm('Delete this map feature?')) return;
    try { await api(`/gis/features/${sel.feature.id}`, { method: 'DELETE' }); setSel(null); load(); } catch (e) { setError(errorText(e)); }
  };

  if (!farm) return <><ErrorNote error={error} /><Typography>Loading…</Typography></>;
  const boundary = boundaries.find((x) => Number(x.is_current)) || null;
  const center: [number, number] = farm.latitude != null ? [Number(farm.latitude), Number(farm.longitude)] : [0, 0];
  const oldVersion = shownVersion != null ? boundaries.find((b) => b.version_no === shownVersion) : null;
  const features = [
    ...(boundary ? [{ id: 'boundary', name: 'Farm boundary', geometry: JSON.parse(boundary.geojson), color: '#6D4C41' }] : []),
    ...(oldVersion && oldVersion !== boundary ? [{ id: `bv${oldVersion.version_no}`, name: `Boundary v${oldVersion.version_no}`, geometry: JSON.parse(oldVersion.geojson), color: '#9C27B0' }] : []),
    ...parcels.filter((p) => p.boundary_geojson).map((p) => ({ id: `parcel-${p.id}`, name: `Parcel ${p.parcel_number}`, geometry: JSON.parse(p.boundary_geojson), color: '#FF8F00' })),
    ...fields.filter((f) => f.boundary_geojson).map((f) => ({ id: `field-${f.id}`, name: `${f.code} ${f.name}`, geometry: JSON.parse(f.boundary_geojson) })),
    ...layerFeatures,
  ];
  const rasters = layers.filter((l) => l.layer_type === 'raster' && l.style).map((l) => {
    const st = JSON.parse(l.style);
    return { id: l.id, name: l.name, url: `/api/v1/gis/layers/${l.id}/image`, bounds: st.bounds, opacity: st.opacity, visible: !!Number(l.is_visible) };
  });
  const vectorLayers = layers.filter((l) => l.layer_type === 'vector');
  const selKey = sel ? `${sel.source.id}:${sel.feature.id != null ? sel.feature.id : ''}` : null;
  const selField = sel && String(sel.source.id).startsWith('field-') ? fields.find((f) => `field-${f.id}` === sel.source.id) : null;
  const selIsLayerFeature = sel && String(sel.source.id).startsWith('layer-') && sel.feature.id;
  const canDraw = can('fields.create') || can('farms.edit') || can('land.edit') || can('gis.create');

  return (
    <>
      <PageHeader title={farm.name} subtitle={`${farm.code} · ${farm.farm_type.replace(/_/g, ' ')} · ${fmt.area(farm.total_area_m2, units)}`}
        actions={can('farms.edit') ? <Button variant="outlined" onClick={() => setEditFarm({ ...farm })}>Edit farm</Button> : undefined} />
      <ErrorNote error={error} />
      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg}</Alert>}
      {farm.latitude == null && <Alert severity="info" sx={{ mb: 2 }}>This farm has no coordinates. Use “Edit farm” to add latitude/longitude and centre the map.</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} lg={8}>
          <MapEditor center={center} zoom={farm.latitude != null ? 16 : 2} features={features} rasters={rasters}
            onPolygon={canDraw ? onPolygon : undefined} onLine={can('gis.create') ? onLine : undefined} onPoint={can('gis.create') ? onPoint : undefined}
            onSelect={(s) => { setSel(s); setAnalysis(null); }} selectedKey={selKey} />
        </Grid>
        <Grid item xs={12} lg={4}>
          {sel && <Card variant="outlined" sx={{ mb: 2, borderColor: '#FFC107' }}><CardContent sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Selected: {(sel.feature.properties && sel.feature.properties.name) || sel.source.name}</Typography>
            <KeyValues data={{ layer: sel.source.name, geometry: sel.feature.geometry && sel.feature.geometry.type,
              ...(sel.feature.properties || {}), name: undefined, layer_id: undefined,
              ...(selField ? { status: selField.status, area: fmt.area(selField.area_m2, units), usable: fmt.area(selField.usable_area_m2, units), current_crop: selField.current_crop } : {}),
              clicked_at: `${sel.latlng[0].toFixed(6)}, ${sel.latlng[1].toFixed(6)}` }} />
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              {selField && can('fields.edit') && <Button size="small" onClick={() => setEditField({ ...selField })}>Edit field</Button>}
              {selField && <Button size="small" onClick={() => showHistory(selField)}>Field history</Button>}
              {selIsLayerFeature && can('gis.edit') && <Button size="small" onClick={renameFeature}>Rename</Button>}
              {selIsLayerFeature && can('gis.delete') && <Button size="small" color="error" onClick={deleteFeature}>Delete</Button>}
            </Box>
            <Typography variant="subtitle2">Spatial analysis</Typography>
            <TextField select size="small" label="Against layer" value={saveForm.analysis_layer || ''} onChange={(e) => setSaveForm({ ...saveForm, analysis_layer: Number(e.target.value) || undefined })}>
              <MenuItem value="">(all map layers)</MenuItem>{vectorLayers.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}</TextField>
            <Box sx={{ display: 'flex', gap: 1 }}>
              {sel.feature.geometry && /Polygon/.test(sel.feature.geometry.type) && <Button size="small" variant="outlined" onClick={() => runAnalysis('within')}>Features inside</Button>}
              <Button size="small" variant="outlined" onClick={() => runAnalysis('nearest')}>Nearest features</Button>
            </Box>
            {analysis && analysis.operation === 'within' && <>
              <Typography variant="body2">{analysis.count} feature(s) inside{analysis.total_length_m ? ` · ${analysis.total_length_m} m of lines` : ''}{analysis.total_area_m2 ? ` · ${fmt.area(analysis.total_area_m2, units)} of polygons` : ''}</Typography>
              {analysis.features.slice(0, 12).map((f: any) => <Typography key={f.id} variant="caption" component="div">{f.type} · {f.name || `#${f.id}`}</Typography>)}
            </>}
            {analysis && analysis.operation === 'nearest' && (analysis.features.length
              ? analysis.features.map((f: any) => <Typography key={f.id} variant="caption" component="div">{f.distance_m} m · {f.type} · {f.name || `#${f.id}`}</Typography>)
              : <Typography variant="caption">No map-layer features nearby.</Typography>)}
            {analysis && <Typography variant="caption" color="text.secondary">{analysis.method}. Only imported or drawn map-layer features are searched.</Typography>}
          </CardContent></Card>}
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>Farm</Typography>
            <KeyValues data={{ owner: farm.owner_name, ownership: farm.ownership_type, status: farm.status, latitude: farm.latitude, longitude: farm.longitude,
              elevation_m: farm.elevation_m, address: farm.address, boundary_version: boundary ? boundary.version_no : null, perimeter_m: boundary ? Number(boundary.perimeter_m) : null }} />
          </CardContent></Card>
          {boundaries.length > 0 && <Card variant="outlined" sx={{ mt: 2 }}>
            <CardContent sx={{ pb: 0 }}><Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Boundary history</Typography>
              <Typography variant="caption" color="text.secondary">Click an older version to show it on the map (purple).</Typography></CardContent>
            <DataTable rows={boundaries} onRowClick={(b) => setShownVersion(shownVersion === b.version_no ? null : b.version_no)}
              cols={[{ key: 'version_no', label: 'Version', render: (b) => <b style={{ color: shownVersion === b.version_no ? '#9C27B0' : undefined }}>v{b.version_no}{Number(b.is_current) ? ' (current)' : ''}</b> },
                { key: 'area_m2', label: 'Area', align: 'right', render: (b) => fmt.area(b.area_m2, units) }, { key: 'source', label: 'Source' },
                { key: 'created_at', label: 'Saved', render: (b) => String(b.created_at).slice(0, 10) }]} />
          </Card>}
          {can('layouts.create') && <Card variant="outlined" sx={{ mt: 2 }}><CardContent sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>New 2D/3D layout</Typography>
            <TextField size="small" label="Layout name" value={layoutName} onChange={(e) => setLayoutName(e.target.value)} />
            <Button variant="outlined" onClick={() => newLayout()}>Create farm-level layout</Button>
            <Typography variant="caption" color="text.secondary">Or create one per field from the table below.</Typography>
          </CardContent></Card>}
        </Grid>
      </Grid>
      <Card variant="outlined" sx={{ mt: 2 }}>
        <CardContent sx={{ pb: 0 }}><Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Fields</Typography></CardContent>
        <DataTable rows={fields} empty="No fields yet. Use “Draw boundary” on the map to create one."
          cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'field_type', label: 'Type', render: (r) => (r.field_type || '–').replace(/_/g, ' ') }, { key: 'status', label: 'Status' },
            { key: 'parent_field_id', label: 'Part of', render: (r) => r.parent_field_id ? (fields.find((f) => f.id === r.parent_field_id) || {}).code || `#${r.parent_field_id}` : '' },
            { key: 'area_m2', label: 'Area', align: 'right', render: (r) => fmt.area(r.area_m2, units) },
            { key: 'usable_area_m2', label: 'Usable', align: 'right', render: (r) => fmt.area(r.usable_area_m2, units) },
            { key: 'current_crop', label: 'Current crop' }, { key: 'plot_count', label: 'Plots', align: 'right' },
            { key: 'actions', label: '', align: 'right', render: (r) => <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'flex-end' }}>
              {can('fields.edit') && <Button size="small" onClick={() => setEditField({ ...r })}>Edit</Button>}
              <Button size="small" onClick={() => showHistory(r)}>History</Button>
              {can('layouts.create') && <Button size="small" onClick={() => newLayout(r.id)}>New layout</Button>}
            </Box> }]} />
        <Box sx={{ p: 1 }}><Link href="/layouts">All layouts →</Link></Box>
      </Card>

      {util && util.by_year.length > 0 && <Card variant="outlined" sx={{ mt: 2 }}>
        <CardContent sx={{ pb: 0 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Land utilisation history</Typography>
          <Typography variant="caption" color="text.secondary">{util.note} Based on planting dates of crop allocations (cancelled ones excluded).</Typography>
        </CardContent>
        <DataTable rows={util.by_year} cols={[{ key: 'year', label: 'Year' }, { key: 'fields_cropped', label: 'Fields cropped', align: 'right' },
          { key: 'allocated_m2', label: 'Cropped area', align: 'right', render: (r) => fmt.area(r.allocated_m2, units) },
          { key: 'usable_m2', label: 'Usable area', align: 'right', render: (r) => fmt.area(r.usable_m2, units) },
          { key: 'cropping_intensity_pct', label: 'Cropping intensity %', align: 'right' }]} />
        <DataTable rows={util.by_field} cols={[{ key: 'year', label: 'Year' }, { key: 'code', label: 'Field' }, { key: 'crops', label: 'Crops' },
          { key: 'allocations', label: 'Allocations', align: 'right' }, { key: 'allocated_m2', label: 'Allocated', align: 'right', render: (r) => fmt.area(r.allocated_m2, units) },
          { key: 'utilization_pct', label: 'Use %', align: 'right' }]} />
      </Card>}
      <FarmPhotos farmId={Number(id)} />

      {/* save a drawn geometry */}
      <Dialog open={!!drawn} onClose={() => setDrawn(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Save drawn {drawn ? drawn.geometry.type.replace('LineString', 'line').toLowerCase() : ''}</DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 2, pt: '8px !important' }}>
          {drawn && drawn.area && <Alert severity="info">Area {fmt.area(drawn.area.m2, units)} ({drawn.area.ha} ha / {drawn.area.acre} ac) · perimeter {drawn.area.perimeter_m} m</Alert>}
          {drawn && drawn.length_m != null && <Alert severity="info">Length {drawn.length_m} m</Alert>}
          <TextField select size="small" label="Save as" value={target} onChange={(e) => setTarget(e.target.value as SaveTarget)}>
            {drawn && drawn.geometry.type === 'Polygon' && can('fields.create') && <MenuItem value="field">New field</MenuItem>}
            {drawn && drawn.geometry.type === 'Polygon' && can('fields.edit') && fields.length > 0 && <MenuItem value="replace_field">New boundary for an existing field</MenuItem>}
            {drawn && drawn.geometry.type === 'Polygon' && can('farms.edit') && <MenuItem value="boundary">Farm boundary (new version)</MenuItem>}
            {drawn && drawn.geometry.type === 'Polygon' && can('land.edit') && parcels.length > 0 && <MenuItem value="parcel">Land parcel boundary</MenuItem>}
            {can('gis.create') && <MenuItem value="feature">Map feature (on a layer)</MenuItem>}
          </TextField>
          {target === 'field' && <>
            <TextField size="small" label="Field code" required value={saveForm.code || ''} onChange={(e) => setSaveForm({ ...saveForm, code: e.target.value })} />
            <TextField size="small" label="Field name" required value={saveForm.name || ''} onChange={(e) => setSaveForm({ ...saveForm, name: e.target.value })} />
            <TextField size="small" type="number" label="Unusable area inside (m²)" value={saveForm.unusable_area_m2 || ''} onChange={(e) => setSaveForm({ ...saveForm, unusable_area_m2: Number(e.target.value) || undefined })} />
          </>}
          {target === 'replace_field' && <TextField select size="small" label="Field" value={saveForm.field_id || ''} onChange={(e) => setSaveForm({ ...saveForm, field_id: e.target.value })}
            helperText="The area is recomputed; allocations larger than the new usable area are refused.">
            {fields.map((f) => <MenuItem key={f.id} value={f.id}>{f.code} {f.name}</MenuItem>)}</TextField>}
          {target === 'parcel' && <TextField select size="small" label="Parcel" value={saveForm.parcel_id || ''} onChange={(e) => setSaveForm({ ...saveForm, parcel_id: e.target.value })}
            helperText="The parcel area is recomputed from the polygon.">
            {parcels.map((p) => <MenuItem key={p.id} value={p.id}>{p.parcel_number}{p.boundary_geojson ? ' (replace boundary)' : ''}</MenuItem>)}</TextField>}
          {target === 'feature' && <>
            <TextField select size="small" label="Layer" value={saveForm.layer_id || 'new'} onChange={(e) => setSaveForm({ ...saveForm, layer_id: e.target.value })}>
              <MenuItem value="new">New layer…</MenuItem>{vectorLayers.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}</TextField>
            {(saveForm.layer_id || 'new') === 'new' && <TextField size="small" label="New layer name" placeholder="Farm features" value={saveForm.layer_name || ''} onChange={(e) => setSaveForm({ ...saveForm, layer_name: e.target.value })} />}
            <TextField size="small" label="Feature name" placeholder="e.g. Well 2, Hedge, Gate" value={saveForm.name || ''} onChange={(e) => setSaveForm({ ...saveForm, name: e.target.value })} />
            <TextField size="small" label="Description" value={saveForm.description || ''} onChange={(e) => setSaveForm({ ...saveForm, description: e.target.value })} />
          </>}
        </DialogContent>
        <DialogActions><Button onClick={() => setDrawn(null)}>Discard</Button>
          <Button variant="contained" onClick={saveDrawn} disabled={(target === 'parcel' && !saveForm.parcel_id) || (target === 'replace_field' && !saveForm.field_id)}>Save</Button></DialogActions>
      </Dialog>

      {/* edit farm */}
      <Dialog open={!!editFarm} onClose={() => setEditFarm(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Edit farm {farm.code}</DialogTitle>
        {editFarm && <DialogContent>
          <Grid container spacing={2} sx={{ pt: 1 }}>
            <Grid item xs={8}><TextField fullWidth size="small" label="Name" value={editFarm.name || ''} onChange={(e) => setEditFarm({ ...editFarm, name: e.target.value })} /></Grid>
            <Grid item xs={4}><TextField select fullWidth size="small" label="Status" value={editFarm.status || 'active'} onChange={(e) => setEditFarm({ ...editFarm, status: e.target.value })}>
              {['active', 'inactive', 'archived'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField select fullWidth size="small" label="Classification" value={editFarm.farm_type} onChange={(e) => setEditFarm({ ...editFarm, farm_type: e.target.value })}>
              {FARM_TYPES.map((t) => <MenuItem key={t} value={t}>{t.replace(/_/g, ' ')}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField select fullWidth size="small" label="Branch" value={editFarm.branch_id || ''} onChange={(e) => setEditFarm({ ...editFarm, branch_id: e.target.value })}>
              <MenuItem value="">(none)</MenuItem>{branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" label="Owner" value={editFarm.owner_name || ''} onChange={(e) => setEditFarm({ ...editFarm, owner_name: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField select fullWidth size="small" label="Ownership" value={editFarm.ownership_type || ''} onChange={(e) => setEditFarm({ ...editFarm, ownership_type: e.target.value })}>
              <MenuItem value="">(not recorded)</MenuItem>{OWNERSHIP.map((o) => <MenuItem key={o} value={o}>{o.replace(/_/g, ' ')}</MenuItem>)}</TextField></Grid>
            <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Latitude" value={editFarm.latitude ?? ''} onChange={(e) => setEditFarm({ ...editFarm, latitude: e.target.value })} /></Grid>
            <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Longitude" value={editFarm.longitude ?? ''} onChange={(e) => setEditFarm({ ...editFarm, longitude: e.target.value })} /></Grid>
            <Grid item xs={4}><TextField fullWidth size="small" type="number" label="Elevation (m)" value={editFarm.elevation_m ?? ''} onChange={(e) => setEditFarm({ ...editFarm, elevation_m: e.target.value })} /></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label="Address" multiline minRows={2} value={editFarm.address || ''} onChange={(e) => setEditFarm({ ...editFarm, address: e.target.value })} /></Grid>
            <Grid item xs={12}><TextField fullWidth size="small" label="Description" multiline minRows={2} value={editFarm.description || ''} onChange={(e) => setEditFarm({ ...editFarm, description: e.target.value })} /></Grid>
          </Grid>
          <Typography variant="caption" color="text.secondary">The farm area comes from the boundary; draw a new boundary on the map to change it. Every change is recorded in the audit log.</Typography>
        </DialogContent>}
        <DialogActions><Button onClick={() => setEditFarm(null)}>Cancel</Button><Button variant="contained" onClick={saveFarm}>Save</Button></DialogActions>
      </Dialog>

      {/* edit field */}
      <Dialog open={!!editField} onClose={() => setEditField(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Edit field</DialogTitle>
        {editField && <DialogContent>
          <Grid container spacing={2} sx={{ pt: 1 }}>
            <Grid item xs={4}><TextField fullWidth size="small" label="Code" value={editField.code || ''} onChange={(e) => setEditField({ ...editField, code: e.target.value })} /></Grid>
            <Grid item xs={8}><TextField fullWidth size="small" label="Name" value={editField.name || ''} onChange={(e) => setEditField({ ...editField, name: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField select fullWidth size="small" label="Status" value={editField.status} onChange={(e) => setEditField({ ...editField, status: e.target.value })}>
              {FIELD_STATUS.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField select fullWidth size="small" label="Classification" value={editField.field_type || ''} onChange={(e) => setEditField({ ...editField, field_type: e.target.value })}>
              <MenuItem value="">(none)</MenuItem>{Array.from(new Set([...FIELD_TYPES, ...(editField.field_type ? [editField.field_type] : [])])).map((t) => <MenuItem key={t} value={t}>{t.replace(/_/g, ' ')}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField select fullWidth size="small" label="Land parcel" value={editField.parcel_id || ''} onChange={(e) => setEditField({ ...editField, parcel_id: e.target.value })}>
              <MenuItem value="">(none)</MenuItem>{parcels.map((p) => <MenuItem key={p.id} value={p.id}>{p.parcel_number}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField select fullWidth size="small" label="Part of field" value={editField.parent_field_id || ''} onChange={(e) => setEditField({ ...editField, parent_field_id: e.target.value })}>
              <MenuItem value="">(none)</MenuItem>{fields.filter((f) => f.id !== editField.id).map((f) => <MenuItem key={f.id} value={f.id}>{f.code} {f.name}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label="Area (m²)" disabled={!!editField.boundary_geojson} value={editField.area_m2 ?? ''}
              helperText={editField.boundary_geojson ? 'from the boundary' : 'no boundary drawn'} onChange={(e) => setEditField({ ...editField, area_m2: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField fullWidth size="small" type="number" label="Unusable area (m²)"
              value={editField.unusable_area_m2 ?? Math.max(Number(editField.area_m2) - Number(editField.usable_area_m2), 0)}
              onChange={(e) => setEditField({ ...editField, unusable_area_m2: e.target.value })} /></Grid>
          </Grid>
          <Typography variant="caption" color="text.secondary">To change the boundary, draw it on the map and save it as “New boundary for an existing field”.</Typography>
        </DialogContent>}
        <DialogActions><Button onClick={() => setEditField(null)}>Cancel</Button><Button variant="contained" onClick={saveField}>Save</Button></DialogActions>
      </Dialog>

      {/* field history */}
      <Dialog open={!!history} onClose={() => setHistory(null)} maxWidth="md" fullWidth>
        <DialogTitle>Field history: {history && `${history.field.code} ${history.field.name}`}</DialogTitle>
        {history && <DialogContent>
          <Typography variant="subtitle2">Crops grown ({history.allocations.length})</Typography>
          <DataTable rows={history.allocations} empty="No allocations yet."
            cols={[{ key: 'planting_date', label: 'Planted', render: (a) => a.planting_date ? String(a.planting_date).slice(0, 10) : '–' }, { key: 'crop', label: 'Crop' }, { key: 'variety', label: 'Variety' },
              { key: 'plot_code', label: 'Plot' }, { key: 'allocated_area_m2', label: 'Area', align: 'right', render: (a) => fmt.area(a.allocated_area_m2, units) },
              { key: 'status', label: 'Status' }, { key: 'harvested_on', label: 'Harvested', render: (a) => a.harvested_on ? String(a.harvested_on).slice(0, 10) : '' }]} />
          <Typography variant="subtitle2" sx={{ mt: 2 }}>Changes</Typography>
          <DataTable rows={history.changes} empty="No recorded changes (or no permission to read the audit log)."
            cols={[{ key: 'created_at', label: 'When', render: (c) => String(c.created_at).replace('T', ' ').slice(0, 16) }, { key: 'username', label: 'By' }, { key: 'action', label: 'Action' },
              { key: 'after_data', label: 'Details', render: (c) => <Typography variant="caption" sx={{ wordBreak: 'break-all' }}>{String(c.after_data || '').slice(0, 200)}</Typography> }]} />
        </DialogContent>}
        <DialogActions><Button onClick={() => setHistory(null)}>Close</Button></DialogActions>
      </Dialog>
    </>
  );
}
