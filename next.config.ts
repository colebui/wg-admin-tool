import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['pg'],
  // How long the browser keeps a page it already has, in seconds: 30 after it was open, 60 after someone
  // reached for its link (components/FastLink.tsx). Reaching for it again starts the 60 anew, so
  // components/ConsoleMemory.tsx renews a copy that is over a minute old. Any change made in the same tab
  // throws all of them away. For the other tabs, components/PrivacyToggle.tsx does it when privacy mode goes on.
  experimental: { staleTimes: { dynamic: 30, static: 60 } },
  // The public demo's nightly reset runs the SQL migrations on the server.
  outputFileTracingIncludes: { '/api/cron/reset-demo': ['./db/migrations/**/*'] },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
