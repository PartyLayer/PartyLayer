/**
 * Template registry. Each entry maps to a directory under `templates/<id>/`.
 * New templates (next-ssr, vue-nuxt-pinia, vanilla) are added here as they land.
 */
export interface TemplateMeta {
  /** Directory name under templates/ and the --template flag value. */
  id: string;
  /** Human label shown in the picker. */
  label: string;
  /** One-line hint shown next to the label. */
  hint: string;
  /** Where the template reads its WalletConnect project id from. */
  walletConnect: WalletConnectEnv;
}

/** The environment variable and file a template reads the WalletConnect project id from. */
export interface WalletConnectEnv {
  /** Framework-prefixed variable name, e.g. VITE_WALLETCONNECT_PROJECT_ID. */
  variable: string;
  /** Git-ignored file the framework loads in development (`.env.local`, or `.env` for Nuxt). */
  file: string;
  /** The template file that turns WalletConnect on; replaced by an "off" version without a project id. */
  module: string;
}

const VITE_ENV: WalletConnectEnv = { variable: 'VITE_WALLETCONNECT_PROJECT_ID', file: '.env.local', module: 'src/walletconnect.ts' };

export const TEMPLATES: TemplateMeta[] = [
  {
    id: 'react-vite',
    label: 'React + Vite',
    hint: 'React 18, Vite, zero-config PartyLayerKit',
    walletConnect: VITE_ENV,
  },
  {
    id: 'react-tokenization',
    label: 'React + Tokenization vertical',
    hint: 'CIP-0056 holdings, transfers, and issuance over a typed demo backend',
    walletConnect: VITE_ENV,
  },
  {
    id: 'react-dvp',
    label: 'React + DvP vertical',
    hint: 'Atomic delivery versus payment over CIP-0056 allocations',
    walletConnect: VITE_ENV,
  },
  {
    id: 'next-ssr',
    label: 'Next.js (SSR)',
    hint: 'App Router, server-side session via cookieStorage',
    walletConnect: { variable: 'NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID', file: '.env.local', module: 'lib/walletconnect.ts' },
  },
  {
    id: 'vue-nuxt-pinia',
    label: 'Vue + Nuxt + Pinia',
    hint: 'Nuxt 3 SSR session, PartyLayer session in a Pinia store',
    walletConnect: { variable: 'NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID', file: '.env', module: 'lib/walletconnect.ts' },
  },
  {
    id: 'vanilla',
    label: 'Vanilla TypeScript',
    hint: 'No framework — Vite + the @partylayer/sdk client API',
    walletConnect: VITE_ENV,
  },
];

export function isTemplateId(value: string): boolean {
  return TEMPLATES.some((t) => t.id === value);
}

export function getTemplate(id: string): TemplateMeta {
  const template = TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error(`Unknown template "${id}"`);
  return template;
}
