import { Box, Button, Card, CardContent, Chip, Drawer, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { CharacteristicsDialog, DeleteChildButton, EditCropDialog, RotationRestriction, SeasonsPanel, VarietiesPanel } from '../components/CropDetailEditors';
import { CropExtras, NewCropDialog, RequirementsDialog, StagesDialog } from '../components/CropEditors';
import { DataTable, ErrorNote, KeyValues, PageHeader } from '../components/ui';
import { useAuth } from '../lib/auth';
import { api, errorText } from '../lib/api';

const CATS = ['', 'cereal', 'legume', 'vegetable', 'fruit', 'tree', 'root_tuber', 'oilseed', 'fibre', 'forage', 'herb', 'flower', 'other'];

export default function Crops() {
  const { can, user } = useAuth();
  const [rows, setRows] = useState<any[]>([]);
  const [dialog, setDialog] = useState<'new' | 'req' | 'stages' | 'edit' | 'chars' | null>(null);
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api(`/crops?limit=500${q ? `&q=${encodeURIComponent(q)}` : ''}${cat ? `&category=${cat}` : ''}`).then(setRows).catch((e) => setError(errorText(e)));
  }, [q, cat, tick]);
  const editable = (c: any): boolean => can('crops.edit') && (c.organization_id != null || !!(user && user.is_super_admin));
  const open = async (r: any) => {
    try {
      const [d, req] = await Promise.all([api(`/crops/${r.id}`), api(`/crops/${r.id}/requirements`)]);
      setDetail({ ...d, requirements: req.requirements });
    } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <PageHeader title="Crop master data" subtitle="Reference crops plus your organisation's own. Values are generic defaults; review them for your region."
        actions={<>
          {can('crops.create') && <Button variant="contained" onClick={() => setDialog('new')}>New crop</Button>}
          <TextField size="small" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          <TextField size="small" select label="Category" value={cat} onChange={(e) => setCat(e.target.value)} sx={{ minWidth: 140 }}>
            {CATS.map((c) => <MenuItem key={c} value={c}>{c || 'all'}</MenuItem>)}
          </TextField>
        </>} />
      <ErrorNote error={error} />
      <Card variant="outlined">
        <DataTable rows={rows} onRowClick={open} cols={[
          { key: 'color_hex', label: '', render: (r) => <Box sx={{ width: 12, height: 12, bgcolor: r.color_hex || '#ccc', borderRadius: 0.5 }} /> },
          { key: 'common_name', label: 'Crop' }, { key: 'scientific_name', label: 'Scientific name', render: (r) => <i>{r.scientific_name}</i> },
          { key: 'family', label: 'Family' }, { key: 'category', label: 'Category' },
          { key: 'growth_duration_days', label: 'Days', align: 'right' },
          { key: 'spacing', label: 'Row × plant (m)', align: 'right', render: (r) => (r.row_spacing_m ? `${Number(r.row_spacing_m)} × ${Number(r.plant_spacing_m)}` : '–') },
          { key: 'flags', label: '', render: (r) => <>{r.is_nitrogen_fixer ? <Chip size="small" label="N-fixer" sx={{ mr: 0.5 }} /> : null}{r.is_perennial ? <Chip size="small" label="perennial" /> : null}</> },
        ]} />
      </Card>
      <Drawer anchor="right" open={!!detail} onClose={() => setDetail(null)}>
        {detail && <Box sx={{ width: 480, p: 2 }}>
          <Typography variant="h6">{detail.common_name}</Typography>
          <Typography variant="body2" sx={{ fontStyle: 'italic' }}>{detail.scientific_name}{detail.species ? ` · ${detail.species}` : ''} · {detail.family}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{detail.category?.replace('_', ' ')}{detail.growth_duration_days ? ` · ${detail.growth_duration_days} days` : ''}{Number(detail.is_perennial) ? ' · perennial' : ''}{Number(detail.is_nitrogen_fixer) ? ' · N-fixer' : ''}</Typography>
          {detail.description && <Typography variant="body2" sx={{ mb: 1 }}>{detail.description}</Typography>}
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>{detail.organization_id ? 'Organisation crop' : 'Reference crop (editable by a super administrator only)'}</Typography>
          {editable(detail) && <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', rowGap: 1 }}>
            <Button size="small" variant="outlined" onClick={() => setDialog('edit')}>Edit crop</Button>
            <Button size="small" variant="outlined" onClick={() => setDialog('req')}>Requirements</Button>
            <Button size="small" variant="outlined" onClick={() => setDialog('stages')}>Stages</Button>
            <Button size="small" variant="outlined" onClick={() => setDialog('chars')}>Root &amp; canopy</Button>
          </Stack>}
          <Grid container spacing={2}>
            <Grid item xs={12}><Card variant="outlined"><CardContent>
              <Typography variant="subtitle2">Requirements</Typography>
              {detail.requirements ? <KeyValues data={{
                temperature_c: `${detail.requirements.temp_min_c} / ${detail.requirements.temp_opt_min_c}–${detail.requirements.temp_opt_max_c} / ${detail.requirements.temp_max_c}`,
                soil_ph: `${detail.requirements.ph_min} / ${detail.requirements.ph_opt_min}–${detail.requirements.ph_opt_max} / ${detail.requirements.ph_max}`,
                rainfall_mm: `${detail.requirements.rain_min_mm} / ${detail.requirements.rain_opt_min_mm}–${detail.requirements.rain_opt_max_mm} / ${detail.requirements.rain_max_mm}`,
                water: detail.requirements.water_need, light: detail.requirements.light_need,
                npk_kg_ha: `${detail.requirements.n_kg_ha} / ${detail.requirements.p2o5_kg_ha} / ${detail.requirements.k2o_kg_ha}`,
                frost_tolerant: detail.requirements.frost_tolerant ? 'yes' : 'no',
              }} /> : <Typography variant="body2">None recorded.</Typography>}
              <Typography variant="caption" color="text.secondary">min / optimum range / max</Typography>
            </CardContent></Card></Grid>
            <Grid item xs={12}><Card variant="outlined"><CardContent>
              <Typography variant="subtitle2">Growth stages (FAO-56 Kc)</Typography>
              <DataTable rows={detail.growth_stages} cols={[{ key: 'stage_name', label: 'Stage' }, { key: 'duration_days', label: 'Days', align: 'right' }, { key: 'kc', label: 'Kc', align: 'right' }]} />
            </CardContent></Card></Grid>
            <Grid item xs={12}><Card variant="outlined"><CardContent>
              <Typography variant="subtitle2">Root and canopy</Typography>
              {detail.characteristics ? <KeyValues data={{ root_depth_m: detail.characteristics.root_depth_m, root_type: detail.characteristics.root_type, height_m: detail.characteristics.mature_height_m,
                canopy_width_m: detail.characteristics.canopy_width_m, canopy_type: detail.characteristics.canopy_type, shade_tolerance: detail.characteristics.shade_tolerance,
                growth_habit: detail.characteristics.growth_habit }} /> : <Typography variant="body2">None recorded.</Typography>}
            </CardContent></Card></Grid>
            <Grid item xs={12}><Card variant="outlined"><CardContent>
              <VarietiesPanel crop={detail} editable={editable(detail)} onSaved={() => open(detail)} />
            </CardContent></Card></Grid>
            <Grid item xs={12}><Card variant="outlined"><CardContent>
              <SeasonsPanel crop={detail} editable={editable(detail)} onSaved={() => open(detail)} />
            </CardContent></Card></Grid>
            <Grid item xs={12}><Card variant="outlined"><CardContent>
              <RotationRestriction crop={detail} canEditFamily={!!(user && user.is_super_admin) && can('crops.edit')} onSaved={() => open(detail)} />
            </CardContent></Card></Grid>
            <Grid item xs={12}><Card variant="outlined"><CardContent>
              <Typography variant="subtitle2">Companion relationships</Typography>
              <DataTable rows={detail.compatibility} empty="None recorded." cols={[{ key: 'other_name', label: 'With' }, { key: 'relationship', label: 'Relationship' }, { key: 'score', label: 'Score', align: 'right' }]} />
            </CardContent></Card></Grid>
            <Grid item xs={12}><Card variant="outlined"><CardContent>
              <Typography variant="subtitle2">Spacing rules</Typography>
              <DataTable rows={detail.spacing_rules} empty="None recorded." cols={[{ key: 'system', label: 'System' }, { key: 'row_spacing_m', label: 'Row m', align: 'right' },
                { key: 'plant_spacing_m', label: 'Plant m', align: 'right' }, { key: 'arrangement', label: 'Arrangement' }]} />
              <Typography variant="subtitle2" sx={{ mt: 1 }}>Diseases and pests</Typography>
              <DataTable rows={[...detail.diseases.map((d: any) => ({ ...d, key: `d${d.id}`, kind: 'disease', path: 'diseases', name: d.disease_name + (Number(d.soil_borne) ? ' (soil-borne)' : '') })),
                ...detail.pests.map((p: any) => ({ ...p, key: `p${p.id}`, kind: 'pest', path: 'pests', name: p.pest_name }))].map((x) => ({ ...x, id: x.key }))} empty="None recorded."
                cols={[{ key: 'kind', label: '' }, { key: 'name', label: 'Name' }, { key: 'susceptibility', label: 'Susceptibility' },
                  ...(editable(detail) ? [{ key: '_d', label: '', align: 'right' as const, render: (x: any) => <DeleteChildButton path={`/crops/${detail.id}/${x.path}/${x.key.slice(1)}`} label={x.name} onDone={() => open(detail)} /> }] : [])]} />
            </CardContent></Card></Grid>
            {editable(detail) && <Grid item xs={12}><Card variant="outlined"><CardContent>
              <CropExtras crop={detail} crops={rows} canEdit onSaved={() => open(detail)} />
            </CardContent></Card></Grid>}
          </Grid>
        </Box>}
      </Drawer>
      <NewCropDialog open={dialog === 'new'} onClose={() => setDialog(null)} onCreated={(c) => { setTick(tick + 1); if (c) open(c); }} />
      {detail && <RequirementsDialog crop={detail} open={dialog === 'req'} onClose={() => setDialog(null)} onSaved={() => open(detail)} />}
      {detail && <StagesDialog crop={detail} open={dialog === 'stages'} onClose={() => setDialog(null)} onSaved={() => open(detail)} />}
      {detail && <EditCropDialog crop={detail} open={dialog === 'edit'} onClose={() => setDialog(null)} onSaved={() => { open(detail); setTick(tick + 1); }} />}
      {detail && <CharacteristicsDialog crop={detail} open={dialog === 'chars'} onClose={() => setDialog(null)} onSaved={() => open(detail)} />}
    </>
  );
}
