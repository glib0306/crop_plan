import AddIcon from '@mui/icons-material/Add';
import DoNotDisturbOnIcon from '@mui/icons-material/DoNotDisturbOn';
import GrassIcon from '@mui/icons-material/Grass';
import HandshakeIcon from '@mui/icons-material/Handshake';
import LoopIcon from '@mui/icons-material/Loop';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser';
import { Alert, Box, Button, Card, CardContent, Chip, Grid, IconButton, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { IntercropTools, RotationPlans, RotationScenarios } from '../components/RotationPlans';
import CloseIcon from '@mui/icons-material/Close';
import React, { useEffect, useState } from 'react';
import { DataTable, ErrorNote, PageHeader, Stat, statGrid } from '../components/ui';
import { api, errorText, fmt } from '../lib/api';

const SYSTEMS = ['row', 'strip', 'mixed', 'relay', 'companion', 'alley', 'temporal'];

export default function Planning() {
  const [crops, setCrops] = useState<any[]>([]);
  const [seq, setSeq] = useState<(string | null)[]>(['TOMATO', 'BEAN', 'CABBAGE', 'MAIZE']);
  const [rot, setRot] = useState<any>(null);
  const [pair, setPair] = useState<string[]>(['MAIZE', 'BEAN']);
  const [system, setSystem] = useState('row');
  const [ic, setIc] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'check' | 'plans' | 'scenarios' | 'intercrop'>('check');
  const [plans, setPlans] = useState<any[] | null>(null);
  const [pairs, setPairs] = useState<any[] | null>(null);
  // counts for the tiles; refreshed on tab change so plans saved in a tab show up
  useEffect(() => {
    api('/rotation-plans').then(setPlans).catch(() => setPlans(null));
    api('/intercropping/relationships').then(setPairs).catch(() => setPairs(null));
  }, [tab]);

  useEffect(() => { api('/crops?limit=500').then(setCrops).catch((e) => setError(errorText(e))); }, []);
  const annual = crops.filter((c) => !c.is_perennial);
  const name = (code: string | null) => (code ? crops.find((c) => c.code === code)?.common_name || code : 'Fallow');

  const checkRotation = async () => {
    setError(null);
    try { setRot(await api('/rotation-plans/check', { body: { crops: seq } })); } catch (e) { setError(errorText(e)); }
  };
  const evalIntercrop = async () => {
    setError(null);
    try { setIc(await api('/intercropping/evaluate', { body: { crops: pair, system_type: system } })); } catch (e) { setError(errorText(e)); }
  };

  const cropSelect = (value: string | null, onChange: (v: string | null) => void, allowFallow = false) => (
    <TextField select size="small" value={value ?? '__fallow'} onChange={(e) => onChange(e.target.value === '__fallow' ? null : e.target.value)} sx={{ minWidth: 150 }}>
      {allowFallow && <MenuItem value="__fallow">Fallow</MenuItem>}
      {annual.map((c) => <MenuItem key={c.code} value={c.code}>{c.common_name}</MenuItem>)}
    </TextField>
  );

  return (
    <>
      <PageHeader title="Rotation & intercropping" subtitle="Check rotations, save multi-year plans and compare scenarios (FR-011); evaluate and find crop combinations (FR-012)." />
      <ErrorNote error={error} />
      <Box sx={statGrid}>
        <Stat label="Rotation plans" value={plans ? fmt.num(plans.length) : '–'} icon={<LoopIcon />} />
        <Stat label="Approved plans" value={plans ? fmt.num(plans.filter((p) => p.status === 'approved').length) : '–'} icon={<VerifiedUserIcon />} tone="blue" />
        <Stat label="Crops for rotation" value={fmt.num(annual.length)} hint="Annual crops" icon={<GrassIcon />} tone="teal" />
        <Stat label="Good partners" value={pairs ? fmt.num(pairs.filter((p) => p.relationship === 'beneficial').length) : '–'} hint="Beneficial crop pairs" icon={<HandshakeIcon />} tone="amber" />
        <Stat label="Pairs to avoid" value={pairs ? fmt.num(pairs.filter((p) => p.relationship === 'antagonistic').length) : '–'} icon={<DoNotDisturbOnIcon />} tone="red" />
      </Box>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable">
        <Tab value="check" label="Quick check" /><Tab value="plans" label="Rotation plans" /><Tab value="scenarios" label="Rotation scenarios" /><Tab value="intercrop" label="Intercropping partners" />
      </Tabs>
      {tab === 'plans' && <RotationPlans crops={annual} />}
      {tab === 'scenarios' && <RotationScenarios crops={annual} />}
      {tab === 'intercrop' && <IntercropTools crops={annual} />}
      {tab === 'check' && <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Rotation check (cyclic)</Typography>
            {seq.map((c, i) => (
              <Stack key={i} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Chip size="small" label={`Season ${i + 1}`} sx={{ width: 80 }} />
                {cropSelect(c, (v) => setSeq(seq.map((x, j) => (j === i ? v : x))), true)}
                <IconButton size="small" onClick={() => setSeq(seq.filter((_, j) => j !== i))} disabled={seq.length <= 1}><CloseIcon fontSize="small" /></IconButton>
              </Stack>
            ))}
            <Stack direction="row" spacing={1}>
              <Button size="small" startIcon={<AddIcon />} onClick={() => setSeq([...seq, annual[0] ? annual[0].code : null])}>Add season</Button>
              <Button variant="contained" onClick={checkRotation}>Check rotation</Button>
            </Stack>
            {rot && <>
              <Alert severity={rot.valid ? 'success' : 'error'}>{rot.valid ? 'No hard conflicts' : 'Conflicts found'} · score {rot.score}/100 · {rot.families} families</Alert>
              {rot.findings.map((f: any, i: number) => (
                <Alert key={i} severity={f.severity} sx={{ py: 0 }}>
                  <b>{f.rule}</b>{f.seasons.length ? ` (season ${f.seasons.join(' → ')})` : ''}: {f.message}
                </Alert>
              ))}
              <Typography variant="caption" color="text.secondary">Sequence: {seq.map(name).join(' → ')} → (repeat)</Typography>
            </>}
          </CardContent></Card>
        </Grid>
        <Grid item xs={12} md={6}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Intercropping evaluation</Typography>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
              {pair.map((c, i) => <Box key={i}>{cropSelect(c, (v) => setPair(pair.map((x, j) => (j === i ? (v as string) : x))))}</Box>)}
              {pair.length < 5 && <Button size="small" onClick={() => setPair([...pair, annual[0].code])}>+ crop</Button>}
              {pair.length > 2 && <Button size="small" onClick={() => setPair(pair.slice(0, -1))}>− crop</Button>}
            </Stack>
            <TextField select size="small" label="System" value={system} onChange={(e) => setSystem(e.target.value)}>
              {SYSTEMS.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </TextField>
            <Button variant="contained" onClick={evalIntercrop}>Evaluate</Button>
            {ic && <>
              <Alert severity={ic.rating === 'good' ? 'success' : ic.rating === 'fair' ? 'warning' : 'error'}>Overall {ic.overall_score}/100 ({ic.rating}). {ic.note}</Alert>
              {ic.pairs.map((p: any) => (
                <Card key={p.crops.join()} variant="outlined"><CardContent>
                  <Typography variant="subtitle2">{p.crops.map(name).join(' + ')}: {p.overall_score} ({p.rating})</Typography>
                  <DataTable rows={Object.entries(p.factors).map(([k, v]: any) => ({ id: k, factor: k.replace(/_/g, ' '), score: v.score, explanation: v.explanation }))}
                    cols={[{ key: 'factor', label: 'Factor' }, { key: 'score', label: 'Score', align: 'right' }, { key: 'explanation', label: 'Why' }]} />
                  {p.notes.map((n: string) => <Typography key={n} variant="caption" display="block" color="text.secondary">{n}</Typography>)}
                </CardContent></Card>
              ))}
            </>}
          </CardContent></Card>
        </Grid>
      </Grid>}
    </>
  );
}
