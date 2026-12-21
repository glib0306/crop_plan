import { Alert, Box, Button, Card, CardContent, Grid, MenuItem, Tab, Tabs, TextField, Typography } from '@mui/material';
import React, { useEffect, useMemo, useState } from 'react';
import { emptyLayout, heightAt, LayoutDocument } from '../../shared/layout';
import { analyzeNetwork, IrrigationNetwork, NetNode, NetPipe, PipeRole } from '../../shared/network';
import NetworkDesigner, { PIPE_DEFAULTS, Selection } from '../components/NetworkDesigner';
import { dateCol, numCol, opts, Picker, RecordManager, today, useFarmsAndAllocations } from '../components/records';
import { DataTable, ErrorNote, KeyValues, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

const SOURCE_TYPES = ['well', 'borehole', 'river', 'pond', 'tank', 'municipal', 'rainwater'];
const METHODS = ['drip', 'sprinkler', 'micro_sprinkler', 'furrow', 'flood', 'pivot', 'subsurface'];
const emptyNet = (): IrrigationNetwork => ({ nodes: [], pipes: [], minor_loss_pct: 10, max_velocity_m_s: 1.5, pump_efficiency_pct: 65 });

export default function Irrigation() {
  const [tab, setTab] = useState<'design' | 'sources' | 'pumps' | 'schedules'>('design');
  const { farms, farmOpts } = useFarmsAndAllocations();
  return (
    <>
      <PageHeader title="Irrigation design" subtitle="Water sources, irrigation zones and a graphical pipe network designer with hydraulic checks (FR-020). Designs are plans only: CLIS never operates pumps or valves." />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab value="design" label="Zones & network" /><Tab value="sources" label="Water sources" /><Tab value="pumps" label="Pumps" /><Tab value="schedules" label="Schedules" />
      </Tabs>
      {tab === 'pumps' && <Pumps farms={farms} farmOpts={farmOpts} />}
      {tab === 'schedules' && <Schedules />}
      {tab === 'sources' && <RecordManager title="Water sources" perm="irrigation.create" list="/irrigation/water-sources?limit=500" create="/irrigation/water-sources"
            remove={(r) => `/irrigation/water-sources/${r.id}`} update={(r) => `/irrigation/water-sources/${r.id}`}
            fields={[{ k: 'farm_id', label: 'Farm', type: 'select', options: farmOpts, required: true }, { k: 'name', label: 'Name', required: true },
              { k: 'source_type', label: 'Type', type: 'select', options: SOURCE_TYPES, required: true, default: 'well' },
              { k: 'max_flow_m3_h', label: 'Max flow', type: 'number', unit: 'm³/h' }, { k: 'capacity_m3', label: 'Storage', type: 'number', unit: 'm³' },
              { k: 'ec_ds_m', label: 'Water EC', type: 'number', unit: 'dS/m' }, { k: 'latitude', label: 'Latitude', type: 'number' }, { k: 'longitude', label: 'Longitude', type: 'number' }]}
            cols={[{ key: 'name', label: 'Source' }, { key: 'farm_id', label: 'Farm', render: (r) => (farms.find((f) => f.id === r.farm_id) || {}).name || r.farm_id },
              { key: 'source_type', label: 'Type' }, numCol('max_flow_m3_h', 'Max flow m³/h', 1), numCol('capacity_m3', 'Storage m³', 0), numCol('ec_ds_m', 'EC dS/m', 2)]}
            note="The zone designer warns when a network's design flow exceeds its source's maximum flow." />}
      {tab === 'design' && <Design farms={farms} farmOpts={farmOpts} />}
    </>
  );
}

function Design({ farms, farmOpts }: { farms: any[]; farmOpts: { value: any; label: string }[] }) {
  const { can } = useAuth();
  const [farmId, setFarmId] = useState<number | null>(null);
  const [fields, setFields] = useState<any[]>([]);
  const [sources, setSources] = useState<any[]>([]);
  const [layouts, setLayouts] = useState<any[]>([]);
  const [zone, setZone] = useState<any>(null);
  const [zoneTick, setZoneTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (!farmId && farms.length) setFarmId(farms[0].id); }, [farms, farmId]);
  useEffect(() => {
    setZone(null); setFields([]); setSources([]); setLayouts([]);
    if (!farmId) return;
    api(`/farms/${farmId}/fields`).then(setFields).catch(() => undefined);
    api(`/irrigation/water-sources?farm_id=${farmId}&limit=200`).then(setSources).catch(() => undefined);
    api(`/layouts?farm_id=${farmId}`).then(setLayouts).catch(() => undefined);
  }, [farmId]);

  return (
    <>
      <ErrorNote error={error} />
      <Picker label="Farm" value={farmId} onChange={(v) => setFarmId(v ? Number(v) : null)} options={farmOpts} />
      {farmId && <RecordManager title="Irrigation zones" perm="irrigation.create" list={`/irrigation/zones?farm_id=${farmId}&limit=500&_=${zoneTick}`} create="/irrigation/zones"
        remove={(r) => `/irrigation/zones/${r.id}`} fixed={{ farm_id: farmId }} onSelect={setZone}
        fields={[{ k: 'name', label: 'Zone name', required: true }, { k: 'method', label: 'Method', type: 'select', options: METHODS, required: true, default: 'drip' },
          { k: 'field_id', label: 'Field', type: 'select', options: opts(fields, (f) => `${f.code} ${f.name || ''}`) },
          { k: 'water_source_id', label: 'Water source', type: 'select', options: opts(sources, (s) => `${s.name} (${s.source_type})`) },
          { k: 'area_m2', label: 'Area', type: 'number', unit: 'm²' }, { k: 'efficiency_pct', label: 'Efficiency', type: 'number', unit: '%', default: 90 }]}
        cols={[{ key: 'name', label: 'Zone', render: (r) => <b style={{ color: zone && zone.id === r.id ? '#2E7D32' : undefined }}>{r.name}</b> }, { key: 'method', label: 'Method' },
          { key: 'field_id', label: 'Field', render: (r) => (fields.find((f) => f.id === r.field_id) || {}).code || '–' },
          { key: 'water_source_id', label: 'Source', render: (r) => (sources.find((s) => s.id === r.water_source_id) || {}).name || '–' },
          numCol('area_m2', 'Area m²', 0), numCol('efficiency_pct', 'Eff. %', 0)]}
        note="Click a zone to design its pipe network." />}
      {zone && <ZoneNetwork key={zone.id} zone={zone} layouts={layouts} canEdit={can('irrigation.edit')} setError={setError} onSaved={() => setZoneTick(zoneTick + 1)} />}
    </>
  );
}

function ZoneNetwork({ zone, layouts, canEdit, setError, onSaved }: { zone: any; layouts: any[]; canEdit: boolean; setError: (e: string | null) => void; onSaved: () => void }) {
  const [loaded, setLoaded] = useState<any>(null);
  const [doc, setDoc] = useState<LayoutDocument>(emptyLayout(60, 40));
  const [net, setNet] = useState<IrrigationNetwork>(emptyNet());
  const [baseId, setBaseId] = useState<number | null>(null);
  const [sel, setSel] = useState<Selection>(null);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ sev: 'success' | 'warning'; text: string } | null>(null);
  const [infra, setInfra] = useState<any>(null);

  const loadInfra = () => api(`/irrigation/zones/${zone.id}/infrastructure`).then(setInfra).catch(() => undefined);
  useEffect(() => {
    api(`/irrigation/zones/${zone.id}/network`).then((r) => {
      setLoaded(r);
      if (r.document) { setDoc(r.document); setNet({ ...emptyNet(), ...(r.document.network || {}) }); }
    }).catch((e) => setError(errorText(e)));
    loadInfra();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zone.id]);

  /** Before the first save, a field layout can be used as the drawing background. */
  useEffect(() => {
    if (!baseId || (loaded && loaded.document)) return;
    api(`/layouts/${baseId}`).then((l) => l.document && setDoc({ ...l.document, network: undefined })).catch((e) => setError(errorText(e)));
  }, [baseId, loaded, setError]);

  const analysis = useMemo((): ReturnType<typeof analyzeNetwork> | null => {
    if (!net.nodes.length) return null;
    try { return analyzeNetwork(net, (x, y) => heightAt(doc.terrain, x, y)); } catch (e) { return { valid: false, issues: [{ severity: 'error' as const, message: String(e) }], nodes: [], pipes: [], summary: null }; }
  }, [net, doc.terrain]);

  const change = (n: IrrigationNetwork) => { setNet(n); setDirty(true); setMsg(null); };
  const save = async () => {
    setError(null); setMsg(null);
    try {
      const r = await api(`/irrigation/zones/${zone.id}/network`, { body: { network: net, base_layout_id: loaded && loaded.layout ? undefined : baseId || undefined, comment: `network: ${net.nodes.length} nodes, ${net.pipes.length} pipes` } });
      const warn = [...r.warnings, ...(r.analysis.valid ? [] : ['the design still has hydraulic errors (saved as a draft)'])];
      setMsg(warn.length ? { sev: 'warning', text: `Saved as layout #${r.layout_id} version ${r.version_no}. ${warn.join('; ')}.` } : { sev: 'success', text: `Saved as layout #${r.layout_id} version ${r.version_no} (draft; approve it in the layout designer).` });
      setDirty(false);
      setLoaded({ ...(loaded || {}), layout: { id: r.layout_id, status: 'draft', version_no: r.version_no }, document: { ...doc, network: net } });
      loadInfra(); onSaved();
    } catch (e) { setError(errorText(e)); }
  };

  const node = sel && sel.type === 'node' ? net.nodes.find((n) => n.id === sel.id) : undefined;
  const pipe = sel && sel.type === 'pipe' ? net.pipes.find((p) => p.id === sel.id) : undefined;
  const setNode = (patch: Partial<NetNode>) => node && change({ ...net, nodes: net.nodes.map((n) => (n.id === node.id ? { ...n, ...patch } : n)) });
  const setPipe = (patch: Partial<NetPipe>) => pipe && change({ ...net, pipes: net.pipes.map((p) => (p.id === pipe.id ? { ...p, ...patch } : p)) });
  const num = (v: string) => (v === '' ? undefined : Number(v));
  const nf = (label: string, value: any, set: (v: number | undefined) => void, unit?: string, helper?: string) => (
    <TextField size="small" type="number" label={unit ? `${label} (${unit})` : label} value={value ?? ''} helperText={helper} disabled={!canEdit} onChange={(e) => set(num(e.target.value))} />
  );
  const pipeRes = pipe && analysis ? analysis.pipes.find((p: any) => p.id === pipe.id) : null;
  const nodeRes = node && analysis ? analysis.nodes.find((n: any) => n.id === node.id) : null;
  const src = loaded && loaded.water_source;

  return (
    <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', mb: 1 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Network: {zone.name} ({zone.method})</Typography>
        {loaded && loaded.layout && <Typography variant="body2" color="text.secondary">layout #{loaded.layout.id}, version {loaded.layout.version_no}, {loaded.layout.status}</Typography>}
        {src && <Typography variant="body2" color="text.secondary">source: {src.name}{src.max_flow_m3_h != null ? `, max ${Number(src.max_flow_m3_h)} m³/h` : ''}</Typography>}
        <Box sx={{ flex: 1 }} />
        {canEdit && <Button variant="contained" disabled={!dirty || !net.nodes.length} onClick={save}>Save as new version</Button>}
      </Box>
      {loaded && !loaded.document && canEdit && <Box sx={{ mb: 1 }}>
        <TextField select size="small" label="Draw over field layout (optional)" value={baseId || ''} onChange={(e) => setBaseId(Number(e.target.value) || null)} sx={{ minWidth: 320 }}
          helperText="The field outline, beds and any terrain are copied into the network layout on first save; the field layout itself is not changed.">
          <MenuItem value="">(blank 60 × 40 m area)</MenuItem>
          {layouts.filter((l) => l.layout_type !== 'irrigation_network').map((l) => <MenuItem key={l.id} value={l.id}>{l.name} ({l.status})</MenuItem>)}</TextField>
      </Box>}
      {loaded && loaded.layout && (loaded.layout.status === 'approved' || loaded.layout.status === 'published') && canEdit &&
        <Alert severity="info" sx={{ mb: 1 }}>This network is {loaded.layout.status}. Saving creates a new version and returns the layout to draft for re-approval; the approved version is kept.</Alert>}
      {msg && <Alert severity={msg.sev} sx={{ mb: 1 }}>{msg.text}</Alert>}

      <Grid container spacing={2}>
        <Grid item xs={12} lg={8}>
          <NetworkDesigner doc={doc} network={net} onChange={change} analysis={analysis} readOnly={!canEdit} selection={sel} onSelect={setSel} />
        </Grid>
        <Grid item xs={12} lg={4}>
          {node && <Card variant="outlined" sx={{ mb: 2 }}><CardContent sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle2">{node.kind} {node.id}</Typography>
            <TextField size="small" label="Label" value={node.label || ''} disabled={!canEdit} onChange={(e) => setNode({ label: e.target.value || undefined })} />
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
              {nf('x', node.x, (v) => setNode({ x: v ?? 0 }), 'm')}{nf('y', node.y, (v) => setNode({ y: v ?? 0 }), 'm')}
            </Box>
            {nf('Elevation', node.z, (v) => setNode({ z: v }), 'm', doc.terrain ? `blank = terrain (${heightAt(doc.terrain, node.x, node.y).toFixed(2)} m)` : 'blank = 0')}
            {node.kind === 'source' && nf('Supply pressure head', node.supply_head_m, (v) => setNode({ supply_head_m: v }), 'm', 'blank = size a pump (1 bar ≈ 10.2 m)')}
            {node.kind === 'valve' && nf('Valve K', node.valve_k, (v) => setNode({ valve_k: v }), undefined, 'open gate ≈ 0.2, solenoid ≈ 3–5, globe ≈ 10')}
            {node.kind === 'outlet' && <>
              {nf('Demand', node.flow_l_h, (v) => setNode({ flow_l_h: v }), 'L/h')}
              {nf('Required pressure', node.min_pressure_bar, (v) => setNode({ min_pressure_bar: v }), 'bar')}
              <TextField size="small" label="Emitter type" value={node.emitter_type || ''} disabled={!canEdit} onChange={(e) => setNode({ emitter_type: e.target.value || undefined })} />
            </>}
            {nodeRes && <KeyValues data={{ elevation_m: nodeRes.elevation_m, pressure_bar: nodeRes.pressure_bar, required_bar: nodeRes.required_bar }} />}
          </CardContent></Card>}
          {pipe && <Card variant="outlined" sx={{ mb: 2 }}><CardContent sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle2">Pipe {pipe.id}: {pipe.from} → {pipe.to}</Typography>
            <TextField select size="small" label="Role" value={pipe.role} disabled={!canEdit} onChange={(e) => setPipe({ role: e.target.value as PipeRole })}>
              {(Object.keys(PIPE_DEFAULTS) as PipeRole[]).map((r) => <MenuItem key={r} value={r}>{r.replace('_', '-')}</MenuItem>)}</TextField>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
              {nf('Inner Ø', pipe.inner_diameter_mm, (v) => setPipe({ inner_diameter_mm: v ?? 0 }), 'mm')}
              {nf('H-W C', pipe.c, (v) => setPipe({ c: v }), undefined, 'PE 140, PVC 150')}
              {nf('Length', pipe.length_m, (v) => setPipe({ length_m: v }), 'm', 'blank = drawn')}
              <TextField size="small" label="Material" value={pipe.material || ''} disabled={!canEdit} onChange={(e) => setPipe({ material: e.target.value || undefined })} />
              {nf('Outlets along it', pipe.outlets, (v) => setPipe({ outlets: v }), undefined, 'drip line emitters')}
              {nf('Each outlet', pipe.outlet_flow_l_h, (v) => setPipe({ outlet_flow_l_h: v }), 'L/h')}
            </Box>
            {pipeRes && <KeyValues data={{ flow_m3_h: pipeRes.flow_m3_h, velocity_m_s: pipeRes.velocity_m_s, length_m: pipeRes.length_m, friction_loss_m: pipeRes.friction_loss_m, minor_loss_m: pipeRes.minor_loss_m, christiansen_f: pipeRes.f_factor }} />}
          </CardContent></Card>}
          <Card variant="outlined" sx={{ mb: 2 }}><CardContent sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle2">Design settings</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1 }}>
              {nf('Fittings', net.minor_loss_pct, (v) => change({ ...net, minor_loss_pct: v }), '% of friction')}
              {nf('Max velocity', net.max_velocity_m_s, (v) => change({ ...net, max_velocity_m_s: v }), 'm/s')}
              {nf('Pump eff.', net.pump_efficiency_pct, (v) => change({ ...net, pump_efficiency_pct: v }), '%')}
            </Box>
          </CardContent></Card>
          {!net.nodes.length && <Alert severity="info">Start with the Source tool, then add valves, junctions and outlets and join them with the Pipe tool.</Alert>}
          {analysis && <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2">Hydraulics {analysis.valid ? '' : '(not valid yet)'}</Typography>
            {analysis.issues.map((i: any, k: number) => <Alert key={k} severity={i.severity} sx={{ mt: 0.5, py: 0, cursor: i.ref ? 'pointer' : undefined }}
              onClick={() => i.ref && setSel(net.nodes.some((n) => n.id === i.ref) ? { type: 'node', id: i.ref } : { type: 'pipe', id: i.ref })}>{i.message}</Alert>)}
            {analysis.summary && <>
              <KeyValues data={{ total_flow_m3_h: analysis.summary.total_flow_m3_h, total_flow_l_s: analysis.summary.total_flow_l_s, outlets: analysis.summary.outlets,
                total_pipe_length_m: analysis.summary.total_pipe_length_m, ...Object.fromEntries(Object.entries(analysis.summary.pipe_length_by_role_m).map(([k, v]) => [`${k}_length_m`, v])),
                supply_head_m: analysis.summary.supply_head_m, outlet_pressure_variation_pct: analysis.summary.outlet_pressure_variation_pct }} />
              {src && src.max_flow_m3_h != null && analysis.summary.total_flow_m3_h > Number(src.max_flow_m3_h) &&
                <Alert severity="warning" sx={{ mt: 1, py: 0 }}>Design flow exceeds the source&apos;s {Number(src.max_flow_m3_h)} m³/h: run the zone in shifts or split it.</Alert>}
              {analysis.summary.pump && <><Typography variant="subtitle2" sx={{ mt: 1 }}>Pump duty point</Typography>
                <KeyValues data={{ ...analysis.summary.pump, note: undefined }} />
                <Typography variant="caption" color="text.secondary">{analysis.summary.pump.note}</Typography>
                <PumpCheck zone={zone} dirty={dirty || !(loaded && loaded.layout)} /></>}
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>{analysis.summary.method}</Typography>
            </>}
          </CardContent></Card>}
        </Grid>
      </Grid>

      {analysis && analysis.pipes.length > 0 && <>
        <Typography variant="subtitle2" sx={{ mt: 2 }}>Pipe schedule</Typography>
        <DataTable rows={analysis.pipes} onRowClick={(p) => setSel({ type: 'pipe', id: p.id })}
          cols={[{ key: 'id', label: 'Pipe' }, { key: 'role', label: 'Role' }, { key: 'from', label: 'From' }, { key: 'to', label: 'To' }, numCol('inner_diameter_mm', 'Ø mm', 1),
            numCol('length_m', 'Length m', 1), numCol('flow_m3_h', 'Flow m³/h', 3), numCol('velocity_m_s', 'v m/s', 2), numCol('friction_loss_m', 'hf m', 3), numCol('minor_loss_m', 'Minor m', 3)]} />
      </>}
      {infra && (infra.pipes.length > 0 || infra.valves.length > 0) && <>
        <Typography variant="subtitle2" sx={{ mt: 2 }}>Saved infrastructure records</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12} md={6}><DataTable rows={infra.valves} empty="No valves."
            cols={[{ key: 'code', label: 'Valve' }, { key: 'valve_type', label: 'Type' }, numCol('latitude', 'Lat', 6), numCol('longitude', 'Lng', 6)]} /></Grid>
          <Grid item xs={12} md={6}><DataTable rows={infra.emitters} empty="No emitters."
            cols={[{ key: 'emitter_type', label: 'Emitter' }, numCol('flow_l_h', 'L/h', 1), numCol('pressure_bar', 'bar', 2), numCol('count', 'Count', 0)]} /></Grid>
        </Grid>
      </>}
    </CardContent></Card>
  );
}

/** Pump records (equipment data only; CLIS never switches pumps). */
function Pumps({ farms, farmOpts }: { farms: any[]; farmOpts: { value: any; label: string }[] }) {
  const [farmId, setFarmId] = useState<number | null>(null);
  const [sources, setSources] = useState<any[]>([]);
  const [zones, setZones] = useState<any[]>([]);
  useEffect(() => { if (!farmId && farms.length) setFarmId(farms[0].id); }, [farms, farmId]);
  useEffect(() => {
    setSources([]); setZones([]);
    if (!farmId) return;
    api(`/irrigation/water-sources?farm_id=${farmId}&limit=200`).then(setSources).catch(() => undefined);
    api(`/irrigation/zones?farm_id=${farmId}&limit=500`).then(setZones).catch(() => undefined);
  }, [farmId]);
  const name = (list: any[], id: number) => (list.find((x) => x.id === id) || {}).name || '–';
  return (
    <>
      <Picker label="Farm" value={farmId} onChange={(v) => setFarmId(v ? Number(v) : null)} options={farmOpts} />
      {farmId && <RecordManager title="Pumps" perm="irrigation.create" list={`/irrigation/pumps?farm_id=${farmId}&limit=500`} create="/irrigation/pumps"
        remove={(r) => `/irrigation/pumps/${r.id}`} update={(r) => `/irrigation/pumps/${r.id}`} fixed={{ farm_id: farmId }}
        fields={[{ k: 'name', label: 'Name', required: true }, { k: 'pump_type', label: 'Type', type: 'select', required: true, default: 'centrifugal', options: ['centrifugal', 'submersible', 'turbine', 'booster', 'solar', 'other'] },
          { k: 'water_source_id', label: 'Water source', type: 'select', options: opts(sources, (s) => s.name) }, { k: 'irrigation_zone_id', label: 'Zone served', type: 'select', options: opts(zones, (z) => z.name) },
          { k: 'make', label: 'Make' }, { k: 'model', label: 'Model' }, { k: 'rated_flow_m3_h', label: 'Rated flow', type: 'number', unit: 'm³/h' }, { k: 'rated_head_m', label: 'Rated head', type: 'number', unit: 'm' },
          { k: 'power_kw', label: 'Motor power', type: 'number', unit: 'kW' }, { k: 'efficiency_pct', label: 'Efficiency', type: 'number', unit: '%' },
          { k: 'installed_on', label: 'Installed', type: 'date' }, { k: 'notes', label: 'Notes' }]}
        cols={[{ key: 'name', label: 'Pump' }, { key: 'pump_type', label: 'Type' }, { key: 'make', label: 'Make / model', render: (r) => [r.make, r.model].filter(Boolean).join(' ') || '–' },
          { key: 'water_source_id', label: 'Source', render: (r) => name(sources, r.water_source_id) }, { key: 'irrigation_zone_id', label: 'Zone', render: (r) => name(zones, r.irrigation_zone_id) },
          numCol('rated_flow_m3_h', 'Q m³/h', 2), numCol('rated_head_m', 'H m', 1), numCol('power_kw', 'kW', 2), numCol('efficiency_pct', 'η %', 0)]}
        note="Rated duty point from the nameplate or the maker's data. The zone network designer can check a pump against the design duty point." />}
    </>
  );
}

/** Screening check of a recorded pump against the saved network's duty point. */
function PumpCheck({ zone, dirty }: { zone: any; dirty: boolean }) {
  const [pumps, setPumps] = useState<any[]>([]);
  const [pumpId, setPumpId] = useState<number | null>(null);
  const [out, setOut] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api(`/irrigation/pumps?farm_id=${zone.farm_id}&limit=200`).then((ps) => {
      setPumps(ps);
      const own = ps.find((p: any) => p.irrigation_zone_id === zone.id) || ps.find((p: any) => p.water_source_id && p.water_source_id === zone.water_source_id);
      if (own) setPumpId(own.id);
    }).catch(() => undefined);
  }, [zone.id, zone.farm_id, zone.water_source_id]);
  useEffect(() => {
    setOut(null); setErr(null);
    if (pumpId) api(`/irrigation/zones/${zone.id}/pump-check?pump_id=${pumpId}`).then(setOut).catch((e) => setErr(errorText(e)));
  }, [pumpId, zone.id, dirty]);
  if (!pumps.length) return <Typography variant="caption" component="div" color="text.secondary">Record pumps on the Pumps tab to check one against this duty point.</Typography>;
  return (
    <Box sx={{ mt: 1 }}>
      <TextField select size="small" label="Check against pump" value={pumpId || ''} onChange={(e) => setPumpId(Number(e.target.value) || null)} sx={{ minWidth: 220 }}>
        {pumps.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}{p.rated_flow_m3_h != null ? ` (${Number(p.rated_flow_m3_h)} m³/h @ ${Number(p.rated_head_m)} m)` : ''}</MenuItem>)}</TextField>
      {dirty && <Typography variant="caption" component="div" color="text.secondary">The check uses the saved network; save to include unsaved changes.</Typography>}
      {err && <Alert severity="info" sx={{ mt: 1, py: 0 }}>{err}</Alert>}
      {out && <Alert severity={out.adequate === false ? 'error' : out.adequate ? 'success' : 'info'} sx={{ mt: 1, py: 0 }}>
        {out.adequate === false ? 'Pump not adequate: ' : out.adequate ? 'Pump adequate: ' : ''}{out.notes.join('; ')}.
        {out.method && <Typography variant="caption" component="div">{out.method}. Confirm with the maker's curve.</Typography>}
      </Alert>}
    </Box>
  );
}

/** Irrigation schedules: plans only, approved by a person, never sent to equipment. */
function Schedules() {
  const { can } = useAuth();
  const [rows, setRows] = useState<any[]>([]);
  const [zones, setZones] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ start_date: today(), interval_days: 3, source: 'manual' });
  const [error, setError] = useState<string | null>(null);
  const [zoneFilter, setZoneFilter] = useState<number | null>(null);
  const load = () => api('/irrigation/schedules').then(setRows).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); api('/irrigation/zones?limit=500').then(setZones).catch(() => undefined); }, []);
  const create = async () => {
    setError(null);
    try { await api('/irrigation/schedules', { body: form }); setForm({ ...form, depth_mm: undefined, duration_min: undefined }); load(); } catch (e) { setError(errorText(e)); }
  };
  const status = async (r: any, s: string) => {
    setError(null);
    try { await api(`/irrigation/schedules/${r.id}/status`, { method: 'PUT', body: { status: s } }); load(); } catch (e) { setError(errorText(e)); }
  };
  const del = async (r: any) => {
    if (!window.confirm('Delete this draft schedule?')) return;
    try { await api(`/irrigation/schedules/${r.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); }
  };
  const num = (k: string, label: string, unit?: string) => (
    <TextField size="small" type="number" label={unit ? `${label} (${unit})` : label} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value === '' ? undefined : Number(e.target.value) })} />
  );
  const shown = rows.filter((r) => !zoneFilter || r.irrigation_zone_id === zoneFilter);
  return (
    <Card variant="outlined"><CardContent>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Irrigation schedules</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Plans for people to carry out. Approving a schedule records the decision; CLIS never starts pumps or opens valves. Depth can come from the irrigation calculator or the AI recommendation.</Typography>
      <ErrorNote error={error} />
      {can('irrigation.create') && <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 1, mb: 1.5 }}>
        <TextField select size="small" label="Zone" value={form.irrigation_zone_id || ''} onChange={(e) => setForm({ ...form, irrigation_zone_id: Number(e.target.value) || undefined })}>
          {zones.map((z) => <MenuItem key={z.id} value={z.id}>{z.name} ({z.method})</MenuItem>)}</TextField>
        <TextField size="small" type="date" label="Start" InputLabelProps={{ shrink: true }} value={form.start_date || ''} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
        <TextField size="small" type="date" label="End" InputLabelProps={{ shrink: true }} value={form.end_date || ''} onChange={(e) => setForm({ ...form, end_date: e.target.value || undefined })} />
        {num('interval_days', 'Every', 'days')}{num('depth_mm', 'Depth', 'mm')}{num('duration_min', 'Run time', 'min')}
        <TextField select size="small" label="Basis" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
          <MenuItem value="manual">manual</MenuItem><MenuItem value="calculated">calculated (FAO-56)</MenuItem><MenuItem value="ai_recommended">AI recommended (reviewed)</MenuItem></TextField>
        <Button variant="contained" disabled={!form.irrigation_zone_id || !form.start_date} onClick={create}>Add draft</Button>
      </Box>}
      <Picker label="Filter by zone" value={zoneFilter} onChange={(v) => setZoneFilter(v ? Number(v) : null)} options={opts(zones, (z) => z.name)} />
      <DataTable rows={shown} empty="No schedules."
        cols={[{ key: 'zone_name', label: 'Zone' }, dateCol('start_date', 'Start'), dateCol('end_date', 'End'), numCol('interval_days', 'Every (d)', 0), numCol('depth_mm', 'Depth mm', 1),
          numCol('duration_min', 'Run min', 0), { key: 'source', label: 'Basis' }, { key: 'status', label: 'Status' },
          { key: '_a', label: '', align: 'right', render: (r) => <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'flex-end' }}>
            {r.status === 'draft' && can('irrigation.approve') && <Button size="small" onClick={() => status(r, 'approved')}>Approve</Button>}
            {r.status !== 'archived' && can('irrigation.edit') && <Button size="small" color="inherit" onClick={() => status(r, 'archived')}>Archive</Button>}
            {r.status === 'draft' && can('irrigation.delete') && <Button size="small" color="inherit" onClick={() => del(r)}>Delete</Button>}
          </Box> }]} />
    </CardContent></Card>
  );
}
