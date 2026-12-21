import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/Delete';
import RedoIcon from '@mui/icons-material/Redo';
import UndoIcon from '@mui/icons-material/Undo';
import {
  Alert, Box, Button, ButtonGroup, Card, CardContent, Chip, Divider, FormControlLabel, IconButton, List, ListItemButton, ListItemText,
  MenuItem, Snackbar, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutDocument, LayoutObject, layoutStatistics, validateLayout } from '../../../shared/layout';
import LayoutCanvas2D, { Tool, TYPE_STYLE } from '../../components/LayoutCanvas2D';
import { ErrorNote } from '../../components/ui';
import { api, download, errorText, saveBlob } from '../../lib/api';
import { useAuth } from '../../lib/auth';

const Layout3D = dynamic(() => import('../../components/Layout3D'), { ssr: false });
const HISTORY_LIMIT = 100;

export default function Designer() {
  const { query } = useRouter();
  const id = query.id as string | undefined;
  const { can } = useAuth();
  const [layout, setLayout] = useState<any>(null);
  const [version, setVersion] = useState<number>(0);
  const [doc, setDoc] = useState<LayoutDocument | null>(null);
  const [past, setPast] = useState<LayoutDocument[]>([]);
  const [future, setFuture] = useState<LayoutDocument[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [snap, setSnap] = useState(true);
  const [showPlants, setShowPlants] = useState(true);
  const [mode, setMode] = useState<'2d' | '3d'>('2d');
  const [crops, setCrops] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [versions, setVersions] = useState<any[]>([]);
  const [viewing, setViewing] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const committed = useRef<LayoutDocument | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const d = await api(`/layouts/${id}`);
      setLayout(d.layout); setDoc(d.document); committed.current = d.document; setVersion(d.version ? d.version.version_no : 0);
      setPast([]); setFuture([]); setDirty(false); setViewing(null);
      api(`/layouts/${id}/versions`).then(setVersions).catch(() => setVersions([]));
      setCrops(await api('/crops?limit=500'));
    } catch (e) { setError(errorText(e)); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const cropColors = useMemo(() => Object.fromEntries(crops.map((c) => [c.code, c.color_hex || '#8BC34A'])), [crops]);
  const validation = useMemo(() => (doc ? validateLayout(doc) : { valid: true, issues: [] }), [doc]);
  const stats = useMemo(() => (doc ? layoutStatistics(doc) : null), [doc]);
  const issuesFor = useMemo(() => new Set(validation.issues.filter((i) => i.severity === 'error' && i.object).map((i) => i.object as string)), [validation]);
  const sel = doc && selected ? doc.objects.find((o) => o.id === selected) || null : null;

  /** Apply a change. commit=false is used while dragging; the history entry is written on release. */
  const change = (next: LayoutDocument, commit = true) => {
    if (commit && committed.current) {
      setPast((p) => [...p.slice(-HISTORY_LIMIT + 1), committed.current as LayoutDocument]);
      setFuture([]);
      committed.current = next;
    }
    setDoc(next);
    setDirty(true);
  };
  const undo = () => { if (!past.length || !doc) return; const prev = past[past.length - 1]; setFuture((f) => [committed.current as LayoutDocument, ...f]); setPast(past.slice(0, -1)); committed.current = prev; setDoc(prev); setDirty(true); };
  const redo = () => { if (!future.length) return; const nxt = future[0]; setPast((p) => [...p, committed.current as LayoutDocument]); setFuture(future.slice(1)); committed.current = nxt; setDoc(nxt); setDirty(true); };
  const updateSel = (patch: Partial<LayoutObject>) => doc && sel && change({ ...doc, objects: doc.objects.map((o) => (o.id === sel.id ? { ...o, ...patch } : o)) });
  const del = () => { if (doc && sel) { change({ ...doc, objects: doc.objects.filter((o) => o.id !== sel.id) }); setSelected(null); } };
  const dup = () => {
    if (!doc || !sel) return;
    const copy = { ...sel, id: `${sel.type}-${Date.now().toString(36)}`, x: sel.x + sel.w + (doc.grid || 1), label: sel.label ? `${sel.label} copy` : undefined };
    change({ ...doc, objects: [...doc.objects, copy] }); setSelected(copy.id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); redo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'd') { e.preventDefault(); dup(); }
      else if (e.key === 'Delete') del();
      else if (e.key === 'Escape') { setTool('select'); setSelected(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const save = async () => {
    if (!doc) return;
    try {
      const comment = window.prompt('Version comment (optional)') || undefined;
      const r = await api(`/layouts/${id}/versions`, { body: { document: doc, comment } });
      setVersion(r.version_no); setDirty(false);
      setToast(`Saved version ${r.version_no}${r.validation.valid ? '' : ' (has validation errors)'}`);
      setLayout(await api(`/layouts/${id}`).then((d) => d.layout));
      setViewing(null);
      api(`/layouts/${id}/versions`).then(setVersions).catch(() => undefined);
    } catch (e) { setError(errorText(e)); }
  };
  /** Load an older version into the editor. Saving it makes it the newest version; history is never rewritten. */
  const openVersion = async (n: number) => {
    if (dirty && !window.confirm('Discard unsaved changes and open version ' + n + '?')) return;
    try {
      const v = await api(`/layouts/${id}/versions/${n}`);
      committed.current = v.document; setDoc(v.document); setPast([]); setFuture([]); setSelected(null);
      const latest = versions.length ? versions[0].version_no : version;
      setViewing(n === latest ? null : n); setDirty(false);
      setToast(n === latest ? `Version ${n} (current)` : `Showing version ${n}. Save it to restore it as a new version.`);
    } catch (e) { setError(errorText(e)); }
  };
  const useFieldBoundary = async () => {
    if (!doc) return;
    try {
      const g = await api(`/layouts/${id}/field-geometry`);
      if (doc.objects.length && !window.confirm(`Replace the field outline with the ${g.source} boundary (${g.width} × ${g.length} m)? Objects keep their positions, measured from the new south-west corner.`)) return;
      change({ ...doc, origin: g.origin, field: { ...doc.field, width: g.width, length: g.length, boundary: g.boundary } });
      setToast(`Boundary from ${g.source}${g.holes_ignored ? ` (${g.holes_ignored} hole(s) ignored)` : ''}`);
    } catch (e) { setError(errorText(e)); }
  };
  const onBoundary = (ring: [number, number][]) => {
    if (!doc) return;
    const maxX = Math.max(doc.field.width, ...ring.map((p) => p[0])), maxY = Math.max(doc.field.length, ...ring.map((p) => p[1]));
    if (ring.some((p) => p[0] < 0 || p[1] < 0)) { setError('The boundary must lie at or above/right of the field origin (0, 0).'); return; }
    change({ ...doc, field: { ...doc.field, width: maxX, length: maxY, boundary: ring } });
    setTool('select');
    setToast('Field boundary drawn');
  };
  const recordExport = (format: 'png' | 'pdf' | 'svg') => { api(`/layouts/${id}/export-record`, { body: { format, version_no: version || undefined } }).catch(() => undefined); };
  const setStatus = async (status: string) => {
    try { const d = await api(`/layouts/${id}`, { method: 'PUT', body: { status } }); setLayout(d.layout); setToast(`Status: ${status}`); } catch (e) { setError(errorText(e)); }
  };

  const svgText = () => {
    const svg = svgRef.current!;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const pad = 1;
    clone.setAttribute('viewBox', `${-pad} ${-pad} ${doc!.field.width + 2 * pad} ${doc!.field.length + 2 * pad}`);
    clone.setAttribute('width', String(Math.min(4000, (doc!.field.width + 2) * 20)));
    clone.setAttribute('height', String(Math.min(4000, (doc!.field.length + 2) * 20)));
    return new XMLSerializer().serializeToString(clone);
  };
  const exportSvg = () => { recordExport('svg'); saveBlobSvg(); };
  const saveBlobSvg = () => saveBlob(new Blob([svgText()], { type: 'image/svg+xml' }), `${layout.name}.svg`);
  const exportPng = () => {
    recordExport('png');
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svgText()], { type: 'image/svg+xml' }));
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob((b) => b && saveBlob(b, `${layout.name}.png`), 'image/png');
    };
    img.src = url;
  };
  /** PDF / print: opens a printable page; the browser's "Save as PDF" works offline. */
  const exportPdf = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    recordExport('pdf');
    const s = stats!;
    w.document.write(`<!doctype html><title>${layout.name.replace(/</g, '&lt;')}</title><style>body{font-family:sans-serif;margin:16px}svg{width:100%;height:auto;max-height:80vh}</style>
      <h2>${layout.name.replace(/</g, '&lt;')} — version ${version}</h2><p>Field ${doc!.field.width} m × ${doc!.field.length} m · cropped ${s.cropped_area_m2} m² (${s.utilization_pct}%) · status ${layout.status}</p>${svgText()}
      <script>window.onload=function(){window.print()}<\/script>`);
    w.document.close();
  };

  if (!doc || !layout) return <><ErrorNote error={error} /><Typography>Loading…</Typography></>;
  const editable = can('layouts.edit');

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 80px)' }}>
      <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
        <Typography variant="h6" sx={{ fontWeight: 600, mr: 1 }}>{layout.name}</Typography>
        <Chip size="small" label={viewing ? `viewing v${viewing} (current v${version})` : `v${version}${dirty ? ' · unsaved' : ''}`} color={dirty || viewing ? 'warning' : 'default'} />
        <Chip size="small" label={layout.status} color={layout.status === 'approved' ? 'success' : 'default'} />
        <Box sx={{ flexGrow: 1 }} />
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)}>
          <ToggleButton value="2d">2D</ToggleButton><ToggleButton value="3d">3D</ToggleButton>
        </ToggleButtonGroup>
        <ButtonGroup size="small">
          <Button onClick={exportSvg} disabled={mode !== '2d'}>SVG</Button>
          <Button onClick={exportPng} disabled={mode !== '2d'}>PNG</Button>
          <Button onClick={exportPdf} disabled={mode !== '2d'}>Print / PDF</Button>
          <Button onClick={() => download(`/layouts/${id}/export`, `${layout.name}.json`, { format: 'json' })}>JSON</Button>
        </ButtonGroup>
        {editable && <Button size="small" variant="contained" onClick={save} disabled={!dirty && !viewing}>{viewing && !dirty ? `Restore v${viewing}` : 'Save version'}</Button>}
        {layout.status === 'draft' && editable && <Button size="small" onClick={() => setStatus('in_review')} disabled={dirty}>Submit for review</Button>}
        {layout.status === 'in_review' && can('layouts.approve') && <Button size="small" color="success" onClick={() => setStatus('approved')} disabled={dirty || !validation.valid}>Approve</Button>}
        {layout.status === 'approved' && can('layouts.publish') && <Button size="small" color="success" variant="outlined" onClick={() => setStatus('published')} disabled={dirty || !!viewing}>Publish</Button>}
        {(layout.status === 'approved' || layout.status === 'published') && can('layouts.edit') && <Button size="small" onClick={() => window.confirm('Archive this layout? Its versions are kept.') && setStatus('archived')}>Archive</Button>}
      </Stack>
      <ErrorNote error={error} />
      <Box sx={{ display: 'flex', gap: 1, flexGrow: 1, minHeight: 0 }}>
        {mode === '2d' && editable && (
          <Card variant="outlined" sx={{ width: 150, flexShrink: 0, overflow: 'auto' }}>
            <List dense disablePadding>
              <ListItemButton selected={tool === 'select'} onClick={() => setTool('select')}><ListItemText primary="Select / move" /></ListItemButton>
              <ListItemButton selected={tool === 'measure'} onClick={() => setTool('measure')}><ListItemText primary="Measure" /></ListItemButton>
              <ListItemButton selected={tool === 'boundary'} onClick={() => setTool('boundary')}><ListItemText primary="Field boundary" /></ListItemButton>
              <Divider />
              {Object.entries(TYPE_STYLE).map(([t, s]) => (
                <ListItemButton key={t} selected={tool === `add:${t}`} onClick={() => setTool(`add:${t}` as Tool)}>
                  <Box sx={{ width: 10, height: 10, bgcolor: s.fill, mr: 1, borderRadius: 0.5, border: '1px solid #0003' }} />
                  <ListItemText primary={s.label} />
                </ListItemButton>
              ))}
            </List>
          </Card>
        )}
        <Card variant="outlined" sx={{ flexGrow: 1, minWidth: 0, position: 'relative' }}>
          {mode === '2d'
            ? <LayoutCanvas2D ref={svgRef} doc={doc} selected={selected} tool={editable ? tool : 'select'} snap={snap} cropColors={cropColors} issuesFor={issuesFor}
                showPlants={showPlants} hiddenTypes={hidden} onBoundary={onBoundary} onSelect={setSelected} onChange={editable ? change : () => undefined}
                onAdd={(o) => { change({ ...doc, objects: [...doc.objects, o] }); setSelected(o.id); setTool('select'); }} />
            : <Layout3D doc={doc} cropColors={cropColors} visibleTypes={hidden.size ? new Set(Object.keys(TYPE_STYLE).filter((t) => !hidden.has(t))) : undefined} />}
          {mode === '2d' && <Stack direction="row" spacing={0.5} sx={{ position: 'absolute', bottom: 8, left: 8, bgcolor: '#fffd', borderRadius: 1, px: 1, alignItems: 'center' }}>
            {editable && <><Tooltip title="Undo (Ctrl+Z)"><span><IconButton size="small" onClick={undo} disabled={!past.length}><UndoIcon fontSize="small" /></IconButton></span></Tooltip>
              <Tooltip title="Redo (Ctrl+Y)"><span><IconButton size="small" onClick={redo} disabled={!future.length}><RedoIcon fontSize="small" /></IconButton></span></Tooltip></>}
            <FormControlLabel control={<Switch size="small" checked={snap} onChange={(e) => setSnap(e.target.checked)} />} label={<Typography variant="caption">Snap</Typography>} />
            <TextField size="small" type="number" variant="standard" sx={{ width: 60 }} value={doc.grid || 1} inputProps={{ min: 0.05, step: 0.05 }}
              onChange={(e) => Number(e.target.value) > 0 && change({ ...doc, grid: Number(e.target.value) })} helperText="grid m" />
            <FormControlLabel control={<Switch size="small" checked={showPlants} onChange={(e) => setShowPlants(e.target.checked)} />} label={<Typography variant="caption">Plants</Typography>} />
            <Typography variant="caption" color="text.secondary">wheel = zoom · drag empty area = pan</Typography>
          </Stack>}
        </Card>
        <Card variant="outlined" sx={{ width: 290, flexShrink: 0, overflow: 'auto' }}>
          <CardContent sx={{ display: 'grid', gap: 1.2 }}>
            <Typography variant="subtitle2">Field</Typography>
            <Stack direction="row" spacing={1}>
              <TextField size="small" type="number" label="Width E-W (m)" value={doc.field.width} disabled={!editable}
                onChange={(e) => Number(e.target.value) > 0 && change({ ...doc, field: { ...doc.field, width: Number(e.target.value) } })} />
              <TextField size="small" type="number" label="Length N-S (m)" value={doc.field.length} disabled={!editable}
                onChange={(e) => Number(e.target.value) > 0 && change({ ...doc, field: { ...doc.field, length: Number(e.target.value) } })} />
            </Stack>
            {doc.field.boundary && <Typography variant="caption" color="text.secondary">Boundary polygon: {doc.field.boundary.length - 1} vertices{doc.origin ? ` · georeferenced at ${doc.origin[1].toFixed(6)}, ${doc.origin[0].toFixed(6)}` : ''}</Typography>}
            {editable && <Stack direction="row" spacing={1}>
              <Button size="small" variant="outlined" onClick={useFieldBoundary}>{layout.field_id ? 'Use field boundary' : 'Use farm boundary'}</Button>
              {doc.field.boundary && <Button size="small" onClick={() => change({ ...doc, field: { width: doc.field.width, length: doc.field.length } })}>Clear boundary</Button>}
            </Stack>}
            <Divider />
            <Typography variant="subtitle2">Layers</Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1 }}>
              {Array.from(new Set(doc.objects.map((o) => o.type))).map((t) => (
                <FormControlLabel key={t} sx={{ mr: 0 }} control={<Switch size="small" checked={!hidden.has(t)} onChange={(e) => {
                  const h = new Set(hidden); if (e.target.checked) h.delete(t); else h.add(t); setHidden(h);
                }} />} label={<Typography variant="caption">{TYPE_STYLE[t] ? TYPE_STYLE[t].label : t} ({doc.objects.filter((o) => o.type === t).length})</Typography>} />))}
              {!doc.objects.length && <Typography variant="caption" color="text.secondary">No objects yet.</Typography>}
            </Box>
            <Divider />
            {sel ? <>
              <Stack direction="row" sx={{ alignItems: 'center' }}>
                <Typography variant="subtitle2" sx={{ flexGrow: 1 }}>{TYPE_STYLE[sel.type]?.label || sel.type}</Typography>
                {editable && <><Tooltip title="Duplicate (Ctrl+D)"><IconButton size="small" onClick={dup}><ContentCopyIcon fontSize="small" /></IconButton></Tooltip>
                  <Tooltip title="Delete"><IconButton size="small" onClick={del}><DeleteIcon fontSize="small" /></IconButton></Tooltip></>}
              </Stack>
              <TextField size="small" label="Label" value={sel.label || ''} disabled={!editable} onChange={(e) => updateSel({ label: e.target.value })} />
              <Stack direction="row" spacing={1}>
                {(['x', 'y', 'w', 'l'] as const).map((k) => (
                  <TextField key={k} size="small" type="number" label={{ x: 'X', y: 'Y', w: 'Width', l: 'Length' }[k]} value={sel[k]} disabled={!editable}
                    inputProps={{ step: doc.grid || 0.1 }} onChange={(e) => e.target.value !== '' && updateSel({ [k]: Number(e.target.value) } as any)} />
                ))}
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField size="small" type="number" label="Rotation °" value={sel.rotation || 0} disabled={!editable} onChange={(e) => updateSel({ rotation: Number(e.target.value) })} />
                <TextField size="small" type="number" label="Height m" value={sel.height ?? ''} disabled={!editable} onChange={(e) => updateSel({ height: Number(e.target.value) })} />
              </Stack>
              {['bed', 'tree_row', 'hydro_channel', 'tree'].indexOf(sel.type) >= 0 && <>
                <TextField select size="small" label="Crop" value={sel.crop_code || ''} disabled={!editable}
                  onChange={(e) => {
                    const c = crops.find((x) => x.code === e.target.value);
                    updateSel({ crop_code: e.target.value || undefined, ...(c && sel.type === 'bed' && c.row_spacing_m ? { row_spacing: Number(c.row_spacing_m), plant_spacing: Number(c.plant_spacing_m), arrangement: c.arrangement === 'triangular' ? 'triangular' : 'rectangular' } : {}) });
                  }}>
                  <MenuItem value="">(none)</MenuItem>
                  {crops.map((c) => <MenuItem key={c.code} value={c.code}>{c.common_name}</MenuItem>)}
                </TextField>
                {sel.type !== 'tree' && <Stack direction="row" spacing={1}>
                  <TextField size="small" type="number" label="Row spacing m" value={sel.row_spacing ?? ''} disabled={!editable} inputProps={{ step: 0.05 }} onChange={(e) => updateSel({ row_spacing: Number(e.target.value) || undefined })} />
                  <TextField size="small" type="number" label="Plant spacing m" value={sel.plant_spacing ?? ''} disabled={!editable} inputProps={{ step: 0.05 }} onChange={(e) => updateSel({ plant_spacing: Number(e.target.value) || undefined })} />
                </Stack>}
                {sel.type === 'bed' && <TextField select size="small" label="Arrangement" value={sel.arrangement || 'rectangular'} disabled={!editable} onChange={(e) => updateSel({ arrangement: e.target.value as any })}>
                  <MenuItem value="rectangular">rectangular</MenuItem><MenuItem value="triangular">triangular (staggered)</MenuItem></TextField>}
              </>}
              <Typography variant="caption" color="text.secondary">Area {(sel.w * sel.l).toFixed(2)} m²</Typography>
            </> : <Typography variant="body2" color="text.secondary">Select an object, or pick a tool on the left and click the canvas to place one.</Typography>}
            <Divider />
            <Typography variant="subtitle2">Statistics</Typography>
            {stats && <Typography variant="body2">Field {stats.field_area_m2} m² · cropped {stats.cropped_area_m2} m² ({stats.utilization_pct}%)</Typography>}
            {stats && Object.entries(stats.by_crop).map(([k, v]) => (
              <Typography key={k} variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                <Box component="span" sx={{ display: 'inline-block', width: 10, height: 10, bgcolor: cropColors[k] || '#ccc', mr: 1 }} />
                {crops.find((c) => c.code === k)?.common_name || k}: {v.beds} beds · {v.area_m2} m² · {v.plants.toLocaleString()} plants
              </Typography>
            ))}
            <Divider />
            <Typography variant="subtitle2">Versions</Typography>
            {versions.slice(0, 15).map((v) => (
              <Box key={v.version_no} onClick={() => openVersion(v.version_no)} sx={{ cursor: 'pointer', p: 0.5, borderRadius: 1, bgcolor: (viewing || version) === v.version_no ? '#E8F5E9' : undefined, '&:hover': { bgcolor: '#f5f5f5' } }}>
                <Typography variant="body2">v{v.version_no} · {String(v.created_at).slice(0, 16).replace('T', ' ')} · {v.created_by_user || ''}</Typography>
                {v.comment && <Typography variant="caption" color="text.secondary">{v.comment}</Typography>}
              </Box>))}
            {versions.length > 15 && <Typography variant="caption" color="text.secondary">{versions.length - 15} older versions not shown</Typography>}
            <Divider />
            <Typography variant="subtitle2">Validation</Typography>
            {validation.issues.length === 0 && <Alert severity="success" sx={{ py: 0 }}>No issues</Alert>}
            {validation.issues.slice(0, 30).map((i, k) => (
              <Alert key={k} severity={i.severity} sx={{ py: 0, cursor: i.object ? 'pointer' : undefined }} onClick={() => i.object && setSelected(i.object)}>{i.message}</Alert>
            ))}
          </CardContent>
        </Card>
      </Box>
      <Snackbar open={!!toast} autoHideDuration={3000} onClose={() => setToast(null)} message={toast} />
    </Box>
  );
}
