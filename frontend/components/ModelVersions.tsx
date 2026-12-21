/** FR-031 model lifecycle: trained -> evaluated (metrics recorded) -> approved (sign-off) -> deployed; earlier versions stay for rollback. */
import { Alert, Box, Button, Card, CardContent, Chip, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DataTable, ErrorNote } from './ui';

export default function ModelVersions({ code, onChanged }: { code: string; onChanged: () => void }) {
  const { can } = useAuth();
  const manage = can('ai.manage_ai_models');
  const [data, setData] = useState<any>(null);
  const [metrics, setMetrics] = useState('');
  const [evalFor, setEvalFor] = useState<string | null>(null);
  const [dataset, setDataset] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mon, setMon] = useState<any>(null);

  const load = () => api(`/ai/models/${code}/versions`).then(setData).catch((e) => setError(errorText(e)));
  useEffect(() => { setData(null); setMon(null); setMsg(null); setError(null); load(); api(`/ai/models/${code}/monitoring`).then(setMon).catch(() => undefined); }, [code]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<any>, done: string) => {
    setError(null); setMsg(null);
    try { await fn(); setMsg(done); load(); onChanged(); return true; } catch (e) { setError(errorText(e)); return false; }
  };

  /** "rmse=0.82, r2=0.71" -> [{metric, value}] */
  const parseMetrics = () => metrics.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const [k, v] = p.split('=').map((x) => x.trim());
    if (!k || v === undefined || !isFinite(Number(v))) throw new Error(`write metrics as name=value (got "${p}")`);
    return { metric: k, value: Number(v) };
  });

  if (!data) return <ErrorNote error={error} />;
  return (
    <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{data.model.name} – versions</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{data.model.description}</Typography>
      <ErrorNote error={error} />
      {msg && <Alert severity="success" sx={{ mb: 1 }}>{msg}</Alert>}
      <DataTable rows={data.versions} empty="No versions. Rule-based models need no training; train one from a local dataset below." cols={[
        { key: 'version', label: 'Version' },
        { key: 'status', label: 'Status', render: (r) => <Chip size="small" label={r.status} color={r.status === 'deployed' ? 'success' : r.status === 'approved' ? 'primary' : 'default'} /> },
        { key: 'metrics', label: 'Training metrics', render: (r) => (r.metrics ? Object.entries(r.metrics).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k} ${Number(v).toFixed(3)}`).join(', ') : '–') },
        { key: 'evaluations', label: 'Evaluations', render: (r) => r.evaluations.map((e: any) => `${e.metric} ${Number(e.value)}`).join(', ') || '–' },
        { key: 'approved_by', label: 'Approved by' },
        { key: 'deployed_at', label: 'Deployed', render: (r) => (r.deployed_at ? String(r.deployed_at).slice(0, 16) : '–') },
        { key: '_a', label: '', align: 'right', render: (r) => manage ? <Box sx={{ display: 'flex', gap: 0.5, justifyContent: 'flex-end' }}>
          {['trained', 'evaluated', 'approved'].includes(r.status) && <Button size="small" onClick={() => setEvalFor(r.version)}>Add metrics</Button>}
          {r.status === 'evaluated' && <Button size="small" onClick={() => act(() => api(`/ai/models/${code}/versions/${r.version}/approve`, { body: {} }), `Version ${r.version} approved.`)}>Approve</Button>}
          {['approved', 'evaluated', 'rolled_back'].includes(r.status) && <Button size="small" variant="outlined"
            onClick={() => act(() => api(`/ai/models/${code}/deploy`, { body: { version: r.version } }), `Version ${r.version} deployed; the previous version is kept as rolled back.`)}>{r.status === 'rolled_back' ? 'Roll back to' : 'Deploy'}</Button>}
        </Box> : null },
      ]} />
      {manage && evalFor && <Box sx={{ display: 'flex', gap: 1, mt: 2, alignItems: 'center' }}>
        <TextField size="small" sx={{ flexGrow: 1 }} label={`Hold-out metrics for ${evalFor} (e.g. rmse=0.82, r2=0.71)`} value={metrics} onChange={(e) => setMetrics(e.target.value)} />
        <Button variant="contained" onClick={() => {
          let list: any[];
          try { list = parseMetrics(); } catch (e) { setError(errorText(e)); return; }
          act(() => api(`/ai/models/${code}/versions/${evalFor}/evaluations`, { body: { metrics: list } }), `Recorded ${list.length} metric(s) for ${evalFor}.`).then((ok) => { if (ok) { setMetrics(''); setEvalFor(null); } });
        }}>Save</Button>
        <Button onClick={() => setEvalFor(null)}>Cancel</Button>
      </Box>}
      {mon && <Box sx={{ mt: 2 }}>
        <Typography variant="subtitle2">Performance monitoring</Typography>
        <DataTable rows={mon.versions.map((v: any) => ({ id: v.version, ...v }))} empty="No predictions recorded for this model yet." cols={[
          { key: 'version', label: 'Version' }, { key: 'predictions', label: 'Predictions', align: 'right' },
          { key: 'mean_confidence', label: 'Mean conf.', align: 'right', render: (v) => (v.mean_confidence == null ? '–' : `${Math.round(v.mean_confidence * 100)}%`) },
          { key: 'reviews', label: 'Reviews (approved / rejected / pending)', render: (v) => `${v.reviews.approved} / ${v.reviews.rejected} / ${v.reviews.pending}` },
          { key: 'accuracy', label: 'Against measured yield', render: (v) => (v.accuracy ? `n ${v.accuracy.n} · MAE ${v.accuracy.mae_t_ha} t/ha · MAPE ${v.accuracy.mape_pct ?? '–'}% · bias ${v.accuracy.bias_t_ha} · in interval ${v.accuracy.interval_coverage_pct ?? '–'}%` : '–') }]} />
        <Typography variant="caption" color="text.secondary">{mon.note}</Typography>
      </Box>}
      {manage && <Box sx={{ display: 'flex', gap: 1, mt: 2, alignItems: 'center' }}>
        <TextField size="small" sx={{ flexGrow: 1 }} label="Local dataset path (CSV on the AI server)" value={dataset} onChange={(e) => setDataset(e.target.value)} />
        <Button variant="outlined" disabled={!dataset} onClick={() => act(() => api('/ai/models/train', { body: { model_code: code, dataset_path: dataset } }),
          'Training job queued; the new version appears here as "trained" when it finishes. It is not used until evaluated, approved and deployed.')}>Train new version</Button>
      </Box>}
    </CardContent></Card>
  );
}
