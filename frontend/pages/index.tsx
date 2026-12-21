import AgricultureIcon from '@mui/icons-material/Agriculture';
import ApartmentIcon from '@mui/icons-material/Apartment';
import AutoGraphIcon from '@mui/icons-material/AutoGraph';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import GridViewIcon from '@mui/icons-material/GridView';
import LayersIcon from '@mui/icons-material/Layers';
import MapIcon from '@mui/icons-material/Map';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeart';
import PaymentsIcon from '@mui/icons-material/Payments';
import PieChartIcon from '@mui/icons-material/PieChart';
import PsychologyIcon from '@mui/icons-material/Psychology';
import ShoppingBasketIcon from '@mui/icons-material/ShoppingBasket';
import SpaIcon from '@mui/icons-material/Spa';
import StraightenIcon from '@mui/icons-material/Straighten';
import WaterDropIcon from '@mui/icons-material/Opacity';
import { Alert, Box, Button, Card, CardContent, Grid, Typography } from '@mui/material';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { DataTable, ErrorNote, PageHeader, Stat, statGrid } from '../components/ui';
import { api, errorText, fmt } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useShell } from '../lib/shell';

const MapEditor = dynamic(() => import('../components/MapEditor'), { ssr: false });

/** Card with an icon title, as in the rest of the redesigned UI. */
function Panel({ icon, title, note, action, children, sx }: { icon: React.ReactNode; title: React.ReactNode; note?: string; action?: React.ReactNode; children: React.ReactNode; sx?: any }) {
  return (
    <Card sx={{ height: '100%', ...sx }}>
      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.25 }}>
          <Box sx={{ color: 'primary.main', display: 'flex', '& svg': { fontSize: 24 } }}>{icon}</Box>
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}>{title}</Typography>
            {note && <Typography variant="caption" color="text.secondary">{note}</Typography>}
          </Box>
          {action}
        </Box>
        {children}
      </CardContent>
    </Card>
  );
}

/** Donut of active crop area; segments in each crop's own colour. */
function Donut({ items, total, units }: { items: { label: string; value: number; color: string }[]; total: number; units: 'metric' | 'imperial' }) {
  const R = 52, W = 22, C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
      <Box sx={{ position: 'relative', width: 150, height: 150, flexShrink: 0 }}>
        <svg viewBox="0 0 150 150" width="150" height="150" role="img" aria-label="Crop distribution by area">
          <circle cx="75" cy="75" r={R} fill="none" stroke="#EEF3EC" strokeWidth={W} />
          {items.map((it) => {
            const len = total > 0 ? (it.value / total) * C : 0;
            const el = <circle key={it.label} cx="75" cy="75" r={R} fill="none" stroke={it.color} strokeWidth={W} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset} transform="rotate(-90 75 75)" />;
            offset += len;
            return el;
          })}
        </svg>
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
          <Box><Typography sx={{ fontWeight: 800, fontSize: 17, lineHeight: 1.1 }}>{fmt.area(total, units)}</Typography><Typography variant="caption" color="text.secondary">active area</Typography></Box>
        </Box>
      </Box>
      <Box sx={{ flexGrow: 1, minWidth: 160 }}>
        {items.map((it) => (
          <Box key={it.label} sx={{ display: 'grid', gridTemplateColumns: '12px 1fr auto', gap: 1, alignItems: 'center', py: 0.35 }}>
            <Box sx={{ width: 12, height: 12, borderRadius: 0.75, bgcolor: it.color }} />
            <Typography variant="body2" noWrap>{it.label}</Typography>
            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', color: 'text.secondary' }}>{fmt.area(it.value, units)} ({total ? ((it.value / total) * 100).toFixed(1) : 0}%)</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

const TASK = { crop_suitability: 'Crop suitability', yield_prediction: 'Yield prediction', irrigation: 'Irrigation plan', rotation: 'Crop rotation', crop_allocation: 'Allocation optimisation', intercropping: 'Intercropping' } as Record<string, string>;
function recSummary(r: any): string {
  let res: any = r.result;
  try { if (typeof res === 'string') res = JSON.parse(res); } catch (e) { res = {}; }
  res = res || {};
  if (r.task === 'crop_suitability' && res.ranking) return 'Best: ' + res.ranking.slice(0, 3).map((c: any) => `${c.crop_name} ${c.class}`).join(', ');
  if (r.task === 'yield_prediction' && res.yield_t_ha != null) return `${res.yield_t_ha} t/ha predicted`;
  if (r.task === 'irrigation' && res.suggested_interval_days != null) return `Every ${res.suggested_interval_days} d, ${res.gross_depth_per_event_mm} mm gross`;
  if (r.task === 'rotation' && res.alternatives && res.alternatives[0]) return res.alternatives[0].names.join(' → ');
  if (r.task === 'crop_allocation') return res.allocation && res.allocation.length ? res.allocation.map((a: any) => `${a.crop} ${a.share_pct}%`).join(', ') : 'Nothing allocated';
  return r.model_code ? `${r.model_code} ${r.model_version || ''}` : '';
}

function FarmMap({ farmId, colors }: { farmId: number; colors: Record<string, string> }) {
  const { units } = useAuth();
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    Promise.all([api<any>(`/farms/${farmId}`), api<any[]>(`/farms/${farmId}/fields`), api<any[]>(`/farms/${farmId}/boundary`).catch(() => [])])
      .then(([farm, fields, boundaries]) => { if (live) setData({ farm, fields, boundary: (boundaries as any[]).find((b) => Number(b.is_current)) }); })
      .catch(() => { if (live) setData({ error: true }); });
    return () => { live = false; };
  }, [farmId]);
  if (!data) return <Box sx={{ height: 380, display: 'grid', placeItems: 'center', color: 'text.secondary' }}>Loading map…</Box>;
  if (data.error) return <Alert severity="warning">The map for this farm could not be loaded.</Alert>;
  const features = [
    ...(data.boundary ? [{ id: 'boundary', name: 'Farm boundary', geometry: JSON.parse(data.boundary.geojson), color: '#F2C200' }] : []),
    ...data.fields.filter((f: any) => f.boundary_geojson).map((f: any) => ({
      id: `field-${f.id}`, name: `${f.code} ${f.name}`, geometry: JSON.parse(f.boundary_geojson),
      color: (f.current_crop && colors[f.current_crop]) || '#7CB342',
      label: `${f.code}\n${f.current_crop || f.name}\n${fmt.area(f.area_m2, units)}`,
    })),
  ];
  if (!features.length) {
    return <Alert severity="info">No boundary or fields have been drawn for {data.farm.name} yet. <Link href={`/farms/${farmId}`}><a>Open the farm</a></Link> and use “Draw boundary”.</Alert>;
  }
  const center: [number, number] = data.farm.latitude != null ? [Number(data.farm.latitude), Number(data.farm.longitude)] : [0, 0];
  return <MapEditor center={center} zoom={16} features={features} height={380} />;
}

export default function Dashboard() {
  const { units, can, user } = useAuth();
  const { status, farms, farmId } = useShell();
  const [d, setD] = useState<any>(null);
  const [recs, setRecs] = useState<any[] | null>(null);
  const [crops, setCrops] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api('/dashboard').then(setD).catch((e) => setError(errorText(e)));
    if (can('ai.view')) api<any[]>('/ai/recommendations?status=pending').then(setRecs).catch(() => setRecs([]));
    if (can('crops.view')) api<any[]>('/crops?limit=500').then(setCrops).catch(() => setCrops([]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const c = d ? d.counts : {};
  const farm = farms.find((f) => f.id === farmId);
  const colors = useMemo(() => {
    const m: Record<string, string> = {};
    crops.forEach((x) => { if (x.color) m[x.common_name] = x.color; });
    if (d) d.crop_distribution.forEach((x: any) => { if (x.color) m[x.crop] = x.color; });
    return m;
  }, [crops, d]);
  const dist = d ? d.crop_distribution.map((x: any) => ({ label: x.crop, value: Number(x.area_m2), color: x.color || '#7CB342' })) : [];
  const distTotal = dist.reduce((s: number, x: any) => s + x.value, 0);
  const today = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const ok = (s?: string) => s === 'connected' || s === 'running' || s === 'online';

  const kpis: [string, React.ReactNode, React.ReactNode, any, string?][] = [
    ...(user && user.is_super_admin && Number(c.organizations) > 1 ? [['Organisations', fmt.num(c.organizations), <ApartmentIcon key="o" />, 'blue'] as [string, React.ReactNode, React.ReactNode, any]] : []),
    ['Total farms', fmt.num(c.farms), <AgricultureIcon key="f" />, 'green'],
    ['Total land area', fmt.area(c.land_area_m2, units), <StraightenIcon key="a" />, 'teal'],
    ['Total fields', fmt.num(c.fields), <GridViewIcon key="fi" />, 'green'],
    ['Total plots', fmt.num(c.plots), <LayersIcon key="p" />, 'purple'],
    ['Active allocations', fmt.num(c.active_allocations), <SpaIcon key="al" />, 'green'],
    ['Expected production', d ? `${fmt.num(Number(d.expected_production.expected_kg) / 1000, 1)} t` : '–', <AutoGraphIcon key="e" />, 'amber',
      'Potential yield × area, not a prediction'],
  ];

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Overview of farm layout, crops, production and system intelligence"
        actions={<Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary' }}><CalendarMonthIcon sx={{ color: 'primary.main' }} /><Typography sx={{ fontWeight: 600 }}>Today: {today}</Typography></Box>} />
      <ErrorNote error={error} />
      <Box sx={statGrid}>
        {kpis.map(([l, v, icon, tone, hint]) => <Stat key={l} label={l} value={v} icon={icon} tone={tone} hint={hint} />)}
      </Box>
      {d && d.alerts.map((a: any, i: number) => <Alert key={i} severity={a.severity} sx={{ mb: 1.5 }}>{a.message}</Alert>)}

      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid item xs={12} lg={7.5}>
          <Panel icon={<MapIcon />} title={<>Farm GIS map & field layout{farm ? <Typography component="span" sx={{ fontWeight: 500, color: 'text.secondary' }}> — {farm.name} ({fmt.area(farm.total_area_m2, units)})</Typography> : null}</>}
            action={farm ? <Link href={`/farms/${farm.id}`} passHref><Button component="a" size="small" variant="outlined">Open farm</Button></Link> : undefined}>
            {farm ? <FarmMap farmId={farm.id} colors={colors} /> : <Typography color="text.secondary">No farm registered yet.</Typography>}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>Fields are coloured by their current crop. Pick another farm in the top bar. Background imagery appears when map tiles are installed (see the install guide).</Typography>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={4.5}>
          <Box sx={{ display: 'grid', gap: 2, height: '100%', gridTemplateRows: can('ai.view') ? 'auto 1fr' : '1fr' }}>
            <Panel icon={<PieChartIcon />} title="Crop distribution by area" note="Active allocations across the organisation">
              {d && !dist.length ? <Typography variant="body2" color="text.secondary">No active allocations.</Typography> : <Donut items={dist} total={distTotal} units={units} />}
            </Panel>
            {can('ai.view') && (
              <Panel icon={<PsychologyIcon />} title="AI recommendations" note="Pending professional review; nothing is applied automatically"
                action={<Link href="/ai" passHref><Button component="a" size="small">View all</Button></Link>}>
                {recs && !recs.length && <Typography variant="body2" color="text.secondary">Nothing waiting for review.</Typography>}
                {(recs || []).slice(0, 4).map((r) => (
                  <Box key={r.recommendation_uid} sx={{ display: 'flex', alignItems: 'center', gap: 1.25, py: 0.9, borderTop: '1px solid', borderColor: 'divider' }}>
                    <PsychologyIcon sx={{ color: 'primary.main' }} />
                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{TASK[r.task] || r.task}</Typography>
                      <Typography variant="caption" color="text.secondary" noWrap component="div">{recSummary(r)} · {String(r.created_at).slice(0, 10)}</Typography>
                    </Box>
                    <Link href="/ai" passHref><Button component="a" size="small" variant="contained">Review</Button></Link>
                  </Box>
                ))}
              </Panel>
            )}
          </Box>
        </Grid>
      </Grid>

      <Grid container spacing={2}>
        <Grid item xs={12} md={6} xl={3.5}>
          <Panel icon={<SpaIcon />} title="Upcoming planting" note="Next 60 days">
            <DataTable rows={d ? d.upcoming_planting : []} empty="Nothing planned." cols={[{ key: 'crop', label: 'Crop' }, { key: 'field', label: 'Field' },
              { key: 'allocated_area_m2', label: 'Area', align: 'right', render: (r) => fmt.area(r.allocated_area_m2, units) }, { key: 'planting_date', label: 'Date', render: (r) => String(r.planting_date).slice(0, 10) }]} />
          </Panel>
        </Grid>
        <Grid item xs={12} md={6} xl={3.5}>
          <Panel icon={<ShoppingBasketIcon />} title="Expected harvest" note="Next 60 days">
            <DataTable rows={d ? d.upcoming_harvest : []} empty="No harvest due." cols={[{ key: 'crop', label: 'Crop' }, { key: 'field', label: 'Field' },
              { key: 'allocated_area_m2', label: 'Area', align: 'right', render: (r) => fmt.area(r.allocated_area_m2, units) }, { key: 'expected_harvest_date', label: 'Date', render: (r) => String(r.expected_harvest_date).slice(0, 10) }]} />
          </Panel>
        </Grid>
        <Grid item xs={12} sm={6} md={4} xl={1.66}>
          <Panel icon={<WaterDropIcon />} title="Water" note="Planned, next 30 days">
            <Typography sx={{ fontSize: 26, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{d ? `${fmt.num(d.water_30d.planned_m3, 0)} m³` : '–'}</Typography>
            <Typography variant="caption" color="text.secondary">From approved irrigation schedules</Typography>
          </Panel>
        </Grid>
        <Grid item xs={12} sm={6} md={4} xl={1.66}>
          <Panel icon={<PaymentsIcon />} title="Costs" note="Last 12 months">
            <Typography sx={{ fontSize: 26, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{d ? `${fmt.num(d.costs_12m.total, 0)} ${d.costs_12m.currency || ''}` : '–'}</Typography>
            <Typography variant="caption" color="text.secondary">Measured: {d ? `${fmt.num(Number(d.production_12m.measured_kg) / 1000, 1)} t harvested` : '–'}</Typography>
          </Panel>
        </Grid>
        <Grid item xs={12} md={4} xl={1.68}>
          <Panel icon={<MonitorHeartIcon />} title="System status">
            {[['Local server', status ? 'online' : undefined, 'Online'], ['Database', status ? status.database.status : undefined, status && status.database.status === 'connected' ? 'Running' : 'Down'],
              ['AI engine', status ? status.ai.status : undefined, status && status.ai.status === 'running' ? 'Running' : 'Down']].map(([k, s, label]) => (
              <Box key={k as string} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, py: 0.4 }}>
                {ok(s as string) ? <CheckCircleIcon sx={{ fontSize: 18, color: 'success.main' }} /> : <ErrorIcon sx={{ fontSize: 18, color: s ? 'error.main' : 'text.disabled' }} />}
                <Typography variant="body2" sx={{ flexGrow: 1 }}>{k}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, color: ok(s as string) ? 'success.main' : 'text.secondary' }}>{s ? label : '…'}</Typography>
              </Box>
            ))}
          </Panel>
        </Grid>
      </Grid>
    </>
  );
}
