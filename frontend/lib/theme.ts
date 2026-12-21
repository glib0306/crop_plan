import { createTheme } from '@mui/material';

/** CLIS look: deep-green chrome, bright-green actions, soft green-tinted surfaces. System fonts only (offline). */
export const brand = {
  forest: '#0D4A1C', // sidebar
  forestDeep: '#093814',
  bar: 'linear-gradient(90deg, #0A3A15 0%, #11592A 55%, #167233 100%)',
  leaf: '#21853B', // active navigation, highlights (4.7:1 with white text)
  line: '#DCE7D7',
  head: '#E9F4E6', // table header rows
  page: '#F2F6EF',
};

export const theme = createTheme({
  palette: {
    primary: { main: '#25883A', dark: '#1B6A2C', light: '#4CAF63', contrastText: '#fff' },
    secondary: { main: '#6D4C41' },
    success: { main: '#1F7F36' }, // used for status text: 5:1 on white
    background: { default: brand.page, paper: '#fff' },
    text: { primary: '#1D2B1F', secondary: '#5B6B5E' },
    divider: brand.line,
  },
  typography: {
    fontFamily: '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif',
    fontSize: 13,
    h5: { fontWeight: 700, letterSpacing: '-0.01em' },
    h6: { fontWeight: 700 },
    subtitle1: { fontWeight: 700 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  shape: { borderRadius: 8 },
  components: {
    MuiCard: { styleOverrides: { root: { borderRadius: 12, border: `1px solid ${brand.line}`, boxShadow: '0 1px 3px rgba(13,74,28,0.06)' } } },
    MuiPaper: { styleOverrides: { outlined: { borderColor: brand.line } } },
    MuiButton: {
      styleOverrides: {
        root: { borderRadius: 8 },
        containedPrimary: { boxShadow: 'none', background: 'linear-gradient(180deg, #24873C 0%, #1E7A33 100%)', '&:hover': { boxShadow: '0 2px 6px rgba(37,136,58,0.35)' },
          '&.Mui-disabled': { background: '#E4E9E2', color: '#97A399' } },
      },
    },
    MuiTabs: {
      styleOverrides: {
        root: { minHeight: 40, background: '#fff', border: `1px solid ${brand.line}`, borderRadius: 12, padding: 4, marginBottom: 16 },
        indicator: { display: 'none' },
        flexContainer: { gap: 4 },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          minHeight: 34, padding: '6px 14px', borderRadius: 8, textTransform: 'none', fontWeight: 600, fontSize: 13, color: '#2B3B2E',
          '&.Mui-selected': { color: '#fff', background: 'linear-gradient(180deg, #24873C 0%, #1E7A33 100%)', boxShadow: '0 1px 3px rgba(37,136,58,0.35)' },
          '&:not(.Mui-selected):hover': { background: '#EEF6EC' },
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: { background: brand.head, fontWeight: 700, color: '#1F3B24', borderBottom: `1px solid ${brand.line}` },
        root: { borderBottom: '1px solid #EDF2EA' },
      },
    },
    MuiTableRow: { styleOverrides: { hover: { '&:hover': { background: '#F5FAF3 !important' } } } },
    MuiChip: { styleOverrides: { root: { fontWeight: 600, borderRadius: 7 } } },
    MuiAlert: { styleOverrides: { root: { borderRadius: 10 } } },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 14 } } },
    MuiOutlinedInput: { styleOverrides: { root: { background: '#fff' } } },
  },
});
