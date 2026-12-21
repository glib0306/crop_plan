import AddIcon from '@mui/icons-material/Add';
import AgricultureIcon from '@mui/icons-material/Agriculture';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import HouseSidingIcon from '@mui/icons-material/HouseSiding';
import OpacityIcon from '@mui/icons-material/Opacity';
import StraightenIcon from '@mui/icons-material/Straighten';
import ViewInArIcon from '@mui/icons-material/ViewInAr';
import { Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, TextField } from '@mui/material';
import { useRouter } from 'next/router';
import React, { useCallback, useEffect, useState } from 'react';
import { DataTable, ErrorNote, PageHeader, Stat, statGrid, StatusChip } from '../../components/ui';
import { api, errorText, fmt } from '../../lib/api';
import { useAuth } from '../../lib/auth';

const FARM_TYPES = ['open_field', 'vegetable', 'greenhouse', 'polyhouse', 'hydroponic', 'aquaponic', 'vertical', 'rooftop', 'orchard', 'cereal', 'agroforestry', 'mixed', 'research'];

export default function Farms() {
  const { can, units } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<any>({ farm_type: 'open_field' });

  const load = useCallback(() => api(`/farms?limit=200${q ? `&q=${encodeURIComponent(q)}` : ''}`).then(setRows).catch((e) => setError(errorText(e))), [q]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    try {
      const f = await api('/farms', { body: { ...form, latitude: form.latitude ? Number(form.latitude) : undefined, longitude: form.longitude ? Number(form.longitude) : undefined, elevation_m: form.elevation_m ? Number(form.elevation_m) : undefined } });
      setOpen(false);
      router.push(`/farms/${f.id}`);
    } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <PageHeader title="Farms" subtitle="Registered farms in your organisation"
        actions={<>
          <TextField size="small" placeholder="Search name" value={q} onChange={(e) => setQ(e.target.value)} />
          {can('farms.create') && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen(true)}>Register farm</Button>}
        </>} />
      <ErrorNote error={error} />
      <Box sx={statGrid}>
        <Stat label={q ? 'Farms found' : 'Total farms'} value={fmt.num(rows.length)} icon={<AgricultureIcon />} />
        <Stat label="Total farm area" value={fmt.area(rows.reduce((s, r) => s + Number(r.total_area_m2 || 0), 0), units)} icon={<StraightenIcon />} tone="teal" />
        <Stat label="Active farms" value={fmt.num(rows.filter((r) => r.status === 'active').length)} icon={<CheckCircleIcon />} />
        <Stat label="Greenhouse / polyhouse" value={fmt.num(rows.filter((r) => r.farm_type === 'greenhouse' || r.farm_type === 'polyhouse').length)} icon={<HouseSidingIcon />} tone="blue" />
        <Stat label="Vertical / rooftop" value={fmt.num(rows.filter((r) => r.farm_type === 'vertical' || r.farm_type === 'rooftop').length)} icon={<ViewInArIcon />} tone="purple" />
        <Stat label="Hydroponic / aquaponic" value={fmt.num(rows.filter((r) => r.farm_type === 'hydroponic' || r.farm_type === 'aquaponic').length)} icon={<OpacityIcon />} tone="amber" />
      </Box>
      <Card variant="outlined">
        <DataTable rows={rows} onRowClick={(r) => router.push(`/farms/${r.id}`)} empty="No farms yet. Register the first farm."
          cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'farm_type', label: 'Type', render: (r) => r.farm_type.replace(/_/g, ' ') },
            { key: 'total_area_m2', label: 'Area', align: 'right', render: (r) => fmt.area(r.total_area_m2, units) }, { key: 'ownership_type', label: 'Ownership', render: (r) => (r.ownership_type || '').replace(/_/g, ' ') }, { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} /> }]} />
      </Card>
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Register farm</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ pt: 1 }}>
            <Grid item xs={4}><TextField fullWidth label="Code" required value={form.code || ''} onChange={(e) => setForm({ ...form, code: e.target.value })} helperText="letters, digits, - _" /></Grid>
            <Grid item xs={8}><TextField fullWidth label="Name" required value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField select fullWidth label="Farm type" value={form.farm_type} onChange={(e) => setForm({ ...form, farm_type: e.target.value })}>
              {FARM_TYPES.map((t) => <MenuItem key={t} value={t}>{t.replace(/_/g, ' ')}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField fullWidth label="Owner" value={form.owner_name || ''} onChange={(e) => setForm({ ...form, owner_name: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField select fullWidth label="Ownership" value={form.ownership_type || ''} onChange={(e) => setForm({ ...form, ownership_type: e.target.value || undefined })}>
              <MenuItem value="">(not recorded)</MenuItem>{['owned', 'leased', 'rented', 'communal', 'government', 'cooperative', 'research_station', 'other'].map((o) => <MenuItem key={o} value={o}>{o.replace(/_/g, ' ')}</MenuItem>)}</TextField></Grid>
            <Grid item xs={6}><TextField fullWidth label="Elevation (m)" type="number" value={form.elevation_m || ''} onChange={(e) => setForm({ ...form, elevation_m: e.target.value })} /></Grid>
            <Grid item xs={6}><TextField fullWidth label="Latitude" type="number" value={form.latitude || ''} onChange={(e) => setForm({ ...form, latitude: e.target.value })} helperText="decimal degrees, WGS84" /></Grid>
            <Grid item xs={6}><TextField fullWidth label="Longitude" type="number" value={form.longitude || ''} onChange={(e) => setForm({ ...form, longitude: e.target.value })} /></Grid>
            <Grid item xs={12}><TextField fullWidth label="Address" multiline minRows={2} value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Grid>
          </Grid>
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="contained" onClick={save}>Save</Button></DialogActions>
      </Dialog>
    </>
  );
}
