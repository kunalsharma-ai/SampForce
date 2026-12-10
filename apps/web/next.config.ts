import type { NextConfig } from 'next';
import path from 'node:path';
import pkg from './package.json';

const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

// The Content-Security-Policy (with a per-request script nonce) is set in src/middleware.ts.
const baseHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  // Browsers ignore this over plain HTTP, so it is safe for local runs; behind TLS it pins HTTPS for a year.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

const config: NextConfig = {
  reactStrictMode: true,
  // Linting runs once for the whole monorepo (pnpm lint), not again inside next build.
  eslint: { ignoreDuringBuilds: true },
  // The Docker image build sets NEXT_SKIP_TYPECHECK=1: Next's own type check of the whole app needs more than the ~2 GB of
  // JavaScript heap a small server gives Node and stopped the image build with "heap out of memory". Types are still
  // checked in CI (pnpm typecheck runs tsc --noEmit for the web app) and by a plain pnpm build.
  typescript: { ignoreBuildErrors: process.env.NEXT_SKIP_TYPECHECK === '1' },
  poweredByHeader: false,
  output: 'standalone',
  transpilePackages: ['@dealflow/ui', '@dealflow/types', '@dealflow/help'],
  webpack: (webpackConfig) => {
    // The browser bundle compiles @dealflow/types (and @dealflow/help) from its ES module source rather than the CommonJS build the API
    // uses, so only what a page imports is shipped: the CommonJS build put the whole package (the server's text in
    // four languages, every schema) on every page, the sign-in page included.
    // @dealflow/help too, because its CommonJS build required the whole of @dealflow/types again.
    webpackConfig.resolve.alias = {
      ...webpackConfig.resolve.alias,
      '@dealflow/types$': path.resolve(__dirname, '../../packages/types/src/index.ts'),
      '@dealflow/help$': path.resolve(__dirname, '../../packages/help/src/index.ts'),
    };
    return webpackConfig;
  },
  // Sent with support queries, so the support team knows which build the person was on.
  env: { NEXT_PUBLIC_APP_VERSION: process.env.APP_VERSION ?? pkg.version },
  // The browser talks to the API through this origin, so auth cookies stay first-party.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }];
  },
  async headers() {
    return [
      // Everything except hosted lead forms refuses to be framed.
      { source: '/((?!f/|api/v1/learning/files/|api/v1/learning/certificates/|api/v1/mail/messages/|api/v1/organization/documents/|api/v1/client-workspace/documents/).*)', headers: [...baseHeaders, { key: 'X-Frame-Options', value: 'DENY' }] },
      // Learning files and certificate PDFs are shown inside the app's own pages (ADR 0097); the API answers them with
      // X-Frame-Options SAMEORIGIN (PDFs) or a sandbox policy (everything else), so only the app itself can frame them.
      { source: '/api/v1/learning/:kind(files|certificates)/:path*', headers: baseHeaders },
      // An email's own page (ADR 0111) is shown in the Mail page's sandboxed frame; the API sends SAMEORIGIN and a sandbox policy.
      { source: '/api/v1/mail/messages/:path*', headers: baseHeaders },
      // My Organization and Client Workspace document previews (ADR 0100, 0134) are shown in the app's own frame; the API
      // answers with helmet's SAMEORIGIN and frame-ancestors 'self' (plus a sandbox for anything but PDFs).
      { source: '/api/v1/organization/documents/:path*', headers: baseHeaders },
      { source: '/api/v1/client-workspace/documents/:path*', headers: baseHeaders },
      // Hosted lead forms (/f/:token) are meant to be embedded on the customer's own site.
      { source: '/f/:path*', headers: baseHeaders },
    ];
  },
};

export default config;
