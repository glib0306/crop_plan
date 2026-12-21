/** Farm photographs (FR-002): upload JPEG/PNG/WebP (checked by content on the server), caption, delete. */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Box, Button, Card, CardContent, Dialog, IconButton, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { api, errorText, fileToBase64 } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ErrorNote } from './ui';

export default function FarmPhotos({ farmId }: { farmId: number }) {
  const { can } = useAuth();
  const [photos, setPhotos] = useState<any[]>([]);
  const [caption, setCaption] = useState('');
  const [takenOn, setTakenOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => api(`/farms/${farmId}/photos`).then(setPhotos).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, [farmId]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setError(null); setBusy(true);
    try {
      for (const f of Array.from(files)) {
        if (f.size > 8 * 1024 * 1024) throw new Error(`${f.name} is larger than 8 MB`);
        await api(`/farms/${farmId}/photos`, { body: { data_base64: await fileToBase64(f), caption: caption || f.name.replace(/\.[^.]+$/, ''), taken_on: takenOn || undefined } });
      }
      setCaption(''); load();
    } catch (e) { setError(errorText(e)); load(); } finally { setBusy(false); }
  };
  const del = async (p: any) => {
    if (!window.confirm('Delete this photo?')) return;
    try { await api(`/farms/${farmId}/photos/${p.file}`, { method: 'DELETE' }); load(); } catch (e) { setError(errorText(e)); }
  };

  return (
    <Card variant="outlined" sx={{ mt: 2 }}><CardContent>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Photographs</Typography>
      <ErrorNote error={error} />
      {can('farms.edit') && <Box sx={{ display: 'flex', gap: 1, my: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField size="small" label="Caption" value={caption} onChange={(e) => setCaption(e.target.value)} />
        <TextField size="small" type="date" label="Taken on" InputLabelProps={{ shrink: true }} value={takenOn} onChange={(e) => setTakenOn(e.target.value)} />
        <Button variant="outlined" component="label" disabled={busy}>{busy ? 'Uploading…' : 'Add photos'}
          <input hidden multiple type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} /></Button>
        <Typography variant="caption" color="text.secondary">JPEG, PNG or WebP, up to 8 MB each. Photos may contain GPS data from the camera.</Typography>
      </Box>}
      {photos.length === 0 ? <Typography variant="body2" color="text.secondary">No photos yet.</Typography> :
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 1 }}>
          {photos.map((p) => (
            <Box key={p.file} sx={{ position: 'relative', border: '1px solid', borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
              <img src={p.url} alt={p.caption || 'farm photo'} loading="lazy" onClick={() => setOpen(p)} style={{ width: '100%', height: 120, objectFit: 'cover', cursor: 'zoom-in', display: 'block' }} />
              <Box sx={{ px: 1, py: 0.5 }}>
                <Typography variant="caption" component="div" noWrap>{p.caption || '–'}</Typography>
                <Typography variant="caption" color="text.secondary">{p.taken_on || String(p.uploaded_at).slice(0, 10)}</Typography>
              </Box>
              {can('farms.edit') && <IconButton size="small" aria-label="delete photo" onClick={() => del(p)} sx={{ position: 'absolute', top: 2, right: 2, bgcolor: 'rgba(255,255,255,0.8)' }}><DeleteIcon fontSize="small" /></IconButton>}
            </Box>
          ))}
        </Box>}
      <Dialog open={!!open} onClose={() => setOpen(null)} maxWidth="lg">
        {open && <img src={open.url} alt={open.caption || 'farm photo'} style={{ maxWidth: '90vw', maxHeight: '85vh', display: 'block' }} />}
      </Dialog>
    </CardContent></Card>
  );
}
