import { Alert, Box, Button, Card, CardContent, TextField, Typography } from '@mui/material';
import { Logo } from '../components/AppShell';
import { brand } from '../lib/theme';
import { useRouter } from 'next/router';
import React, { useState } from 'react';
import { errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

export default function Login() {
  const { login } = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
      const next = typeof router.query.next === 'string' && router.query.next.startsWith('/') && !router.query.next.startsWith('//') ? router.query.next : '/';
      router.replace(next);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2, background: `radial-gradient(circle at 20% 15%, #1E7A3A 0%, transparent 45%), linear-gradient(160deg, ${brand.forest} 0%, ${brand.forestDeep} 100%)` }}>
      <Card sx={{ width: 380, maxWidth: '100%', borderRadius: 4, boxShadow: '0 18px 50px rgba(0,0,0,0.35)', border: 0 }} component="form" onSubmit={submit}>
        <Box sx={{ background: brand.bar, color: '#fff', px: 3, py: 2.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Logo size={40} />
          <Box>
            <Typography sx={{ fontWeight: 800, fontSize: 26, lineHeight: 1 }}>CLIS</Typography>
            <Typography sx={{ fontSize: 13, opacity: 0.9 }}>Crop Layout Intelligence System</Typography>
          </Box>
        </Box>
        <CardContent sx={{ display: 'grid', gap: 2, p: 3 }}>
          <Typography sx={{ fontWeight: 700, fontSize: 17 }}>Sign in</Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" required />
          <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          <Button type="submit" variant="contained" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          <Typography variant="caption" color="text.secondary">Local authentication. No internet connection is used.</Typography>
        </CardContent>
      </Card>
    </Box>
  );
}
