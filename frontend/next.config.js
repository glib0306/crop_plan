/** @type {import('next').NextConfig} */
const API = process.env.CLIS_API_URL || 'http://127.0.0.1:4000';

module.exports = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Allows importing ../shared (layout geometry shared with the API).
  experimental: { externalDir: true },
  // Browser talks only to this server; /api/v1 is proxied to the loopback-only API.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API}/api/v1/:path*` }];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'same-origin' },
      ],
    }];
  },
};
