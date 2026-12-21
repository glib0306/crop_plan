import { Alert, Box, Button, Card, CardContent, Chip, Grid, MenuItem, TextField, Typography } from '@mui/material';
import React, { useEffect, useState } from 'react';
import { DataTable, ErrorNote, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

/** Own profile, password and sessions (SRS 3.2). */
export default function Profile() {
  const { user, reload, setUnits } = useAuth();
  const [form, setForm] = useState<any>({});
  const [pw, setPw] = useState<any>({});
  const [sessions, setSessions] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const forced = !!(user && user.must_change_password);

  useEffect(() => {
    if (user) setForm({ full_name: user.full_name, email: user.email || '', preferred_units: user.preferred_units || 'metric', preferred_language: user.preferred_language || '' });
  }, [user]);
  const loadSessions = () => api('/auth/sessions').then(setSessions).catch(() => undefined);
  useEffect(() => { loadSessions(); }, []);

  const saveProfile = async () => {
    setError(null); setMsg(null);
    try {
      await api('/auth/profile', { method: 'PUT', body: { full_name: form.full_name, email: form.email || null, preferred_units: form.preferred_units, preferred_language: form.preferred_language || null } });
      setUnits(form.preferred_units);
      await reload();
      setMsg('Profile saved.');
    } catch (e) { setError(errorText(e)); }
  };
  const changePassword = async () => {
    setError(null); setMsg(null);
    if (pw.new_password !== pw.confirm) { setError('the new passwords do not match'); return; }
    try {
      await api('/auth/change-password', { body: { current_password: pw.current_password, new_password: pw.new_password } });
      setPw({});
      await reload();
      setMsg('Password changed. Your other sessions were signed out.');
      loadSessions();
    } catch (e) { setError(errorText(e)); }
  };
  const revoke = async (s: any) => {
    try { await api(`/auth/sessions/${s.id}`, { method: 'DELETE' }); loadSessions(); } catch (e) { setError(errorText(e)); }
  };

  return (
    <>
      <PageHeader title="My profile" subtitle={user ? `${user.username}${user.organization_name ? ' · ' + user.organization_name : ''} · roles: ${user.roles.join(', ') || 'none'}` : ''} />
      {forced && <Alert severity="warning" sx={{ mb: 2 }}>Your password was set by an administrator. Choose a new password to continue.</Alert>}
      <ErrorNote error={error} />
      {msg && <Alert severity="success" sx={{ mb: 2 }}>{msg}</Alert>}
      <Grid container spacing={2}>
        {!forced && <Grid item xs={12} md={6}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Profile</Typography>
            <TextField size="small" label="Full name" value={form.full_name || ''} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
            <TextField size="small" label="Email" type="email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <TextField select size="small" label="Units" value={form.preferred_units || 'metric'} onChange={(e) => setForm({ ...form, preferred_units: e.target.value })}>
              <MenuItem value="metric">Metric (m, ha, kg)</MenuItem><MenuItem value="imperial">Imperial (ft, ac, lb)</MenuItem></TextField>
            <TextField size="small" label="Language code" placeholder="en" helperText="e.g. en, fr, sw (stored for localisation)" value={form.preferred_language || ''} onChange={(e) => setForm({ ...form, preferred_language: e.target.value })} />
            <Box><Button variant="contained" onClick={saveProfile} disabled={!form.full_name}>Save profile</Button></Box>
          </CardContent></Card>
        </Grid>}
        <Grid item xs={12} md={6}>
          <Card variant="outlined"><CardContent sx={{ display: 'grid', gap: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>Change password</Typography>
            <TextField size="small" type="password" label={forced ? 'Password given by the administrator' : 'Current password'} autoComplete="current-password" value={pw.current_password || ''} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
            <TextField size="small" type="password" label="New password" autoComplete="new-password" helperText="At least 10 characters, with letters and digits" value={pw.new_password || ''} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
            <TextField size="small" type="password" label="Repeat new password" autoComplete="new-password" value={pw.confirm || ''} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
            <Box><Button variant="contained" onClick={changePassword} disabled={!pw.current_password || !pw.new_password}>Change password</Button></Box>
          </CardContent></Card>
        </Grid>
        <Grid item xs={12}>
          <Card variant="outlined"><CardContent sx={{ pb: 0 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>My active sessions</Typography>
            <Typography variant="body2" color="text.secondary">Sign out a browser you no longer use. Use “Log out” for the current one.</Typography>
          </CardContent>
            <DataTable rows={sessions} empty="No active sessions." cols={[{ key: 'created_at', label: 'Signed in (UTC)' }, { key: 'expires_at', label: 'Expires (UTC)' },
              { key: 'ip_address', label: 'IP' }, { key: 'user_agent', label: 'Browser', render: (s) => <span title={s.user_agent}>{String(s.user_agent || '').slice(0, 60)}</span> },
              { key: '_a', label: '', align: 'right', render: (s) => s.current ? <Chip size="small" label="this session" /> : <Button size="small" onClick={() => revoke(s)}>Sign out</Button> }]} />
          </Card>
        </Grid>
      </Grid>
    </>
  );
}
