import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createMDX } from 'fumadocs-mdx/next';

// ESM because fumadocs-mdx requires it (Fumadocs MDX 15: "next.config must be
// ESM"). __dirname and require.resolve are rebuilt so the settings below keep
// their exact meaning.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // /docs is the docs home (content/docs/index.mdx), so
  // the old /docs/introduction URL consolidates into it. Declared here rather
  // than as a redirect() inside a page component: a redirect() in a statically
  // prerendered server component deploys as a 307 with no Location header and
  // an error-shell body. A redirects() entry is resolved at the edge and emits
  // a real 301 with a real Location.
  async redirects() {
    return [
      { source: '/docs/introduction', destination: '/docs', statusCode: 301 },
    ];
  },
  // The Markdown form of a docs page lives at the same URL plus `.md`
  // (/docs/quick-start.md). It is served by the route handler under
  // /llms.mdx, the path Fumadocs documents for this. beforeFiles, so the
  // rewrite wins over the /docs/[...slug] page route. Requests that ask for
  // Markdown with `Accept: text/markdown` on the page URL itself are
  // rewritten by src/middleware.ts.
  async rewrites() {
    return {
      beforeFiles: [
        { source: '/docs.md', destination: '/llms.mdx/docs' },
        { source: '/docs/:path*.md', destination: '/llms.mdx/docs/:path*' },
      ],
    };
  },
  // Produce a self-contained standalone server bundle for host-node deployment.
  output: 'standalone',
  // Next 15 makes tracing root a stable top-level option.
  outputFileTracingRoot: path.resolve(__dirname, '../../'),
  transpilePackages: [
    '@partylayer/react',
    '@partylayer/sdk',
    '@partylayer/core',
    '@partylayer/registry-client',
    '@partylayer/adapter-console',
    '@partylayer/adapter-loop',
    '@partylayer/adapter-cantor8',
    '@partylayer/adapter-bron',
    '@partylayer/adapter-nightly',
    '@partylayer/provider',
  ],
  // Webpack configuration to resolve workspace packages
  webpack: (config, { isServer, dev }) => {
    // Use memory cache in dev to prevent stale chunk errors after file edits
    // Production builds never reuse compiled modules from an earlier build. The
    // docs pages render facts from files webpack does not track (package
    // versions, wallets, errors, git dates), so Vercel's restored cache kept
    // showing the previous release's versions.
    config.cache = dev ? { type: 'memory' } : false;

    // Resolve workspace packages
    config.resolve.alias = {
      ...config.resolve.alias,
      // Workspace library tests still use React 18. The application and every
      // transpiled library must share ONE React Query context under React 19.
      '@tanstack/react-query': path.dirname(require.resolve('@tanstack/react-query/package.json')),
      // Exact-match ($) so bare `@partylayer/react` resolves here as before, while
      // subpaths like `@partylayer/react/query` fall through to the package exports.
      '@partylayer/react$': path.resolve(__dirname, '../../packages/react'),
      '@partylayer/sdk': path.resolve(__dirname, '../../packages/sdk'),
      '@partylayer/core$': path.resolve(__dirname, '../../packages/core'),
      '@partylayer/registry-client': path.resolve(__dirname, '../../packages/registry-client'),
      '@partylayer/adapter-console': path.resolve(__dirname, '../../packages/adapters/console'),
      '@partylayer/adapter-loop': path.resolve(__dirname, '../../packages/adapters/loop'),
      '@partylayer/adapter-cantor8': path.resolve(__dirname, '../../packages/adapters/cantor8'),
      '@partylayer/adapter-bron': path.resolve(__dirname, '../../packages/adapters/bron'),
      '@partylayer/adapter-nightly': path.resolve(__dirname, '../../packages/adapters/nightly'),
      '@partylayer/provider': path.resolve(__dirname, '../../packages/provider'),
    };

    return config;
  },
  // Environment variables
  env: {
    NEXT_PUBLIC_REGISTRY_URL: process.env.NEXT_PUBLIC_REGISTRY_URL || 'http://localhost:3001',
    NEXT_PUBLIC_REGISTRY_CHANNEL: process.env.NEXT_PUBLIC_REGISTRY_CHANNEL || 'stable',
    NEXT_PUBLIC_NETWORK: process.env.NEXT_PUBLIC_NETWORK || 'devnet',
  },
};

const withMDX = createMDX();

export default withMDX(nextConfig);
