import 'leaflet/dist/leaflet.css';
import '../styles/globals.css';
import { CssBaseline, ThemeProvider } from '@mui/material';
import type { AppProps } from 'next/app';
import Head from 'next/head';
import AppShell from '../components/AppShell';
import { AuthProvider } from '../lib/auth';
import { theme } from '../lib/theme';

export default function App({ Component, pageProps, router }: AppProps) {
  const bare = router.pathname === '/login';
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Head><title>CLIS</title><link rel="icon" href="/favicon.svg" type="image/svg+xml" /><meta name="viewport" content="width=device-width, initial-scale=1" /></Head>
      <AuthProvider>
        {bare ? <Component {...pageProps} /> : <AppShell><Component {...pageProps} /></AppShell>}
      </AuthProvider>
    </ThemeProvider>
  );
}
