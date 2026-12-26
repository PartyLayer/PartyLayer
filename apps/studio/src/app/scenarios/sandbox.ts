// The files every Studio sandbox shares: the Studio bridge (a mock CIP-0103
// wallet from @partylayer/testing plus the link to the page around the
// preview), the entry module and the preview stylesheet.
//
// Package versions are not written here. next.config.js reads them from
// packages/*/package.json at build time, so every release moves Studio to the
// versions it just published (see ./versions.ts).
import { PACKAGE_VERSIONS } from './versions';

/** Messages the preview and the page exchange (see components/Workbench.tsx). */
export const BRIDGE_PAGE = 'partylayer-studio';
export const BRIDGE_PREVIEW = 'partylayer-studio-preview';

/** The mock wallet's picker icon: a wallet in PartyLayer yellow on ink. */
export const MOCK_ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='12' fill='%230b0f1a'/%3E%3Crect x='11' y='15' width='26' height='19' rx='4' fill='none' stroke='%23ffcc00' stroke-width='2.5'/%3E%3Cpath d='M27 22.5h10v5H27a2.5 2.5 0 0 1 0-5z' fill='%23ffcc00'/%3E%3C/svg%3E";

/** partylayer.xyz's wallet catalog settings, read from apps/demo at build time (package-versions.js). */
const LIVE_CATALOG = JSON.parse(process.env.STUDIO_LIVE_CATALOG ?? 'null') as {
  channel: 'stable' | 'beta';
  walletOrder: string[];
  walletConnectProjectId: string;
  walletConnectPackage?: boolean;
} | null;

function catalogSource(typed: boolean): string {
  const c = LIVE_CATALOG ?? { channel: 'stable', walletOrder: [], walletConnectProjectId: '' };
  const asConst = typed ? ' as const' : '';
  const separate = 'walletConnectPackage' in c && c.walletConnectPackage;
  const walletConnect = separate
    ? `walletConnect({ projectId: '${c.walletConnectProjectId}' })`
    : `{ projectId: '${c.walletConnectProjectId}' }`;
  const channelType = "channel: 'stable' | 'beta'";
  const annotation = separate
    ? `/** @type {{ ${channelType}, walletConnect: ReturnType<typeof walletConnect> }} */\n`
    : `/** @type {{ ${channelType}, walletConnect: { projectId: string } }} */\n`;
  return `${separate ? "import { walletConnect } from '@partylayer/adapter-walletconnect';\n\n" : ''}// The wallet catalog settings partylayer.xyz uses, so this sandbox lists the
// same wallets, in the same sections and order: the registry channel and
// WalletConnect (the site's public project id) for the client, plus the
// picker's wallet order for PartyLayerKit.
${typed ? '' : annotation}export const clientCatalog = {
  channel: '${c.channel}',
  walletConnect: ${walletConnect},
}${asConst};

export const catalog = {
  ...clientCatalog,
  walletOrder: ${JSON.stringify(c.walletOrder)},
}${asConst};
`;
}

/** The party the mock wallet reports: a Canton party id, hint::1220 + 64 hex digits. */
export const STUDIO_PARTY = 'studio-user::1220a8f3c2e9d4b7a6c5e1f0d9b8a7c6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8';

const HEADER = `// Studio only: your app does not need this file.
//
// 1. A mock CIP-0103 wallet from @partylayer/testing, announced in this page
//    the way a browser extension announces itself. PartyLayer discovers it
//    with no integration code, next to the wallets in the public registry.
// 2. A bridge to the Studio page around this preview: the wallet panel there
//    sets the mock's answer per method (approve, reject or an error) while the
//    preview keeps running, and the preview follows the page's theme.
//
// Sandpack runs modules again after an edit, so all of this is created once
// per page and kept on window.`;

const BRIDGE_CORE = `${HEADER}
import { announceMockWallet, type AnnouncedMockWallet, type MockScenarioName } from '@partylayer/testing';

type Method = 'connect' | 'signMessage' | 'submitTransaction';
export type StudioTheme = 'light' | 'dark';

interface StudioBridge {
  mockWallet: AnnouncedMockWallet;
  theme: StudioTheme;
  listeners: Set<() => void>;
}

function replace(target: Record<string, unknown>, next: unknown) {
  for (const key of Object.keys(target)) delete target[key];
  if (next && typeof next === 'object') Object.assign(target, next);
}

function createBridge(): StudioBridge {
  // The mock reads these objects on every request, so a change from the panel
  // applies to the next request without reloading the preview.
  const scenarios: Partial<Record<Method, MockScenarioName>> = {};
  const delays: Partial<Record<Method, number>> = {};
  const bridge: StudioBridge = {
    mockWallet: announceMockWallet({
      name: 'Mock Wallet',
      icon: ${JSON.stringify(MOCK_ICON)},
      network: 'devnet',
      partyId: '${STUDIO_PARTY}',
      scenarios,
      delays,
    }),
    theme: 'light',
    listeners: new Set(),
  };
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const data = event.data as {
      source?: string;
      theme?: StudioTheme;
      driver?: { scenarios?: unknown; delays?: unknown };
    } | null;
    if (!data || data.source !== '${BRIDGE_PAGE}') return;
    if (data.driver) {
      const before = JSON.stringify([scenarios, delays]);
      replace(scenarios, data.driver.scenarios);
      replace(delays, data.driver.delays);
      if (JSON.stringify([scenarios, delays]) !== before) {
        console.info('[Studio] Mock Wallet answers', { ...scenarios }, 'delays (ms)', { ...delays });
      }
    }
    if (data.theme === 'light' || data.theme === 'dark') {
      bridge.theme = data.theme;
      document.documentElement.dataset.theme = data.theme;
      bridge.listeners.forEach((listener) => listener());
    }
  });
  // Ask the page for the current theme and wallet answers.
  window.parent.postMessage({ source: '${BRIDGE_PREVIEW}', type: 'ready' }, '*');
  return bridge;
}

const host = window as Window & { __partylayerStudio?: StudioBridge };
const bridge = (host.__partylayerStudio ??= createBridge());

export const mockWallet = bridge.mockWallet;

export function getStudioTheme(): StudioTheme {
  return bridge.theme;
}

export function onStudioThemeChange(listener: () => void): () => void {
  bridge.listeners.add(listener);
  return () => bridge.listeners.delete(listener);
}

${catalogSource(true)}`;

/** The bridge for React sandboxes: the core plus a hook for the theme. */
export const STUDIO_BRIDGE_REACT = `${BRIDGE_CORE}
import { useSyncExternalStore } from 'react';

/** The page's theme, for PartyLayerKit's \`theme\` prop. */
export function useStudioTheme(): StudioTheme {
  return useSyncExternalStore(onStudioThemeChange, getStudioTheme, () => 'light');
}
`;

/** The bridge for vanilla TypeScript sandboxes. */
export const STUDIO_BRIDGE_TS = BRIDGE_CORE;

/**
 * The bridge for the Vue sandbox, whose template compiles JavaScript: the same
 * module as BRIDGE_CORE without its type annotations.
 */
export const STUDIO_BRIDGE_JS = `${HEADER}
import { announceMockWallet } from '@partylayer/testing';

/** @param {Record<string, unknown>} target @param {unknown} next */
function replace(target, next) {
  for (const key of Object.keys(target)) delete target[key];
  if (next && typeof next === 'object') Object.assign(target, next);
}

function createBridge() {
  // The mock reads these objects on every request, so a change from the panel
  // applies to the next request without reloading the preview.
  /** @type {Record<string, unknown>} */
  const scenarios = {};
  /** @type {Record<string, unknown>} */
  const delays = {};
  const mockWallet = announceMockWallet({
    name: 'Mock Wallet',
    icon: ${JSON.stringify(MOCK_ICON)},
    network: 'devnet',
    partyId: '${STUDIO_PARTY}',
    scenarios,
    delays,
  });
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const data = event.data;
    if (!data || data.source !== '${BRIDGE_PAGE}') return;
    if (data.driver) {
      const before = JSON.stringify([scenarios, delays]);
      replace(scenarios, data.driver.scenarios);
      replace(delays, data.driver.delays);
      if (JSON.stringify([scenarios, delays]) !== before) {
        console.info('[Studio] Mock Wallet answers', { ...scenarios }, 'delays (ms)', { ...delays });
      }
    }
    if (data.theme === 'light' || data.theme === 'dark') {
      document.documentElement.dataset.theme = data.theme;
    }
  });
  // Ask the page for the current theme and wallet answers.
  window.parent.postMessage({ source: '${BRIDGE_PREVIEW}', type: 'ready' }, '*');
  return { mockWallet };
}

/** @type {Window & { __partylayerStudio?: { mockWallet: unknown } }} */
const host = window;
const bridge = (host.__partylayerStudio ??= createBridge());

export const mockWallet = bridge.mockWallet;

${catalogSource(false)}`;

/** Preview styles: the PartyLayer palette, light and dark, plain CSS. */
export const PREVIEW_STYLES = `:root {
  --bg: #fafaf9;
  --surface: #ffffff;
  --fg: #0b0f1a;
  --fg-2: #3d4452;
  --fg-3: #5b6270;
  --line: rgba(15, 23, 42, 0.1);
  --muted: #f3f4f6;
  --brand: #ffcc00;
  --ok: #1f7a4a;
  --ok-bg: #e9f6ef;
  --bad: #b42318;
  --bad-bg: #fdecea;
  --warn: #8a5a00;
  --warn-bg: #fff5cc;
  color-scheme: light;
}
:root[data-theme='dark'] {
  --bg: #0b0c0e;
  --surface: #131519;
  --fg: #f4f5f7;
  --fg-2: #b4bac5;
  --fg-3: #8f96a3;
  --line: rgba(255, 255, 255, 0.1);
  --muted: #1b1d22;
  --ok: #7fd1a1;
  --ok-bg: rgba(127, 209, 161, 0.12);
  --bad: #ff9b8f;
  --bad-bg: rgba(255, 155, 143, 0.12);
  --warn: #ffd43b;
  --warn-bg: rgba(255, 212, 59, 0.12);
  color-scheme: dark;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--fg); }
body {
  font: 14px/1.55 ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Inter, Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
}
main { max-width: 640px; margin: 0 auto; padding: 24px 20px 32px; display: grid; gap: 16px; }
h1 { margin: 0; font-size: 18px; line-height: 1.3; letter-spacing: -0.01em; }
p { margin: 0; color: var(--fg-2); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.card {
  display: grid; gap: 10px; padding: 14px 16px;
  background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
}
.label {
  margin: 0; font: 600 11px/16px ui-monospace, SFMono-Regular, Menlo, monospace;
  letter-spacing: 0.06em; text-transform: uppercase; color: var(--fg-3);
}
dl { margin: 0; display: grid; grid-template-columns: max-content 1fr; gap: 6px 14px; }
dt { color: var(--fg-3); }
dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
code, pre { font: 12.5px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; }
pre {
  margin: 0; padding: 10px 12px; max-height: 220px; overflow: auto;
  background: var(--muted); border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere;
}
button.action, input {
  font: inherit; border-radius: 10px; min-height: 40px;
}
button.action {
  padding: 0 16px; font-weight: 600; cursor: pointer;
  color: #0b0f1a; background: var(--brand); border: 1px solid transparent;
}
button.action.secondary { background: var(--surface); color: var(--fg); border-color: var(--line); }
button.action:disabled { opacity: 0.55; cursor: default; }
button.action:focus-visible, input:focus-visible { outline: 2px solid var(--fg); outline-offset: 2px; }
input {
  flex: 1 1 220px; min-width: 0; padding: 0 12px;
  color: var(--fg); background: var(--surface); border: 1px solid var(--line);
}
.badge {
  display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px;
  font: 600 12px/20px ui-monospace, SFMono-Regular, Menlo, monospace;
  background: var(--muted); color: var(--fg-2);
}
.badge.ok { background: var(--ok-bg); color: var(--ok); }
.badge.bad { background: var(--bad-bg); color: var(--bad); }
.badge.warn { background: var(--warn-bg); color: var(--warn); }
.error { border-color: color-mix(in srgb, var(--bad) 40%, transparent); }
.error strong { color: var(--bad); }
ol.steps { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
ol.steps li {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
  border: 1px solid var(--line); border-radius: 999px; color: var(--fg-3);
}
ol.steps li[data-state='done'] { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 45%, transparent); }
ol.steps li[data-state='failed'] { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 45%, transparent); }
.log { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.log li { font: 12.5px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--fg-2); overflow-wrap: anywhere; }
.log time { color: var(--fg-3); margin-right: 8px; }
`;

/** React entry: the bridge runs first, so the mock is announced before React mounts. */
export const REACT_ENTRY = `import './studio';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
`;

/**
 * Sandpack's bundler does not resolve package.json "imports", and the SDK
 * loads its hosted wallets (5N Loop, Cauri, OneSwap, Walley, Vala, Supanova)
 * through them ("#partylayer-hosted-loop" and the like). In a sandbox those
 * imports fail and the picker leaves the wallets out, so the page hands the
 * sandbox the SDK's published entry file with each such specifier pointing at
 * the file it maps to (see components/LiveSandbox.tsx). The list is read from
 * packages/sdk/package.json at build time (package-versions.js).
 */
export const SDK_IMPORTS = JSON.parse(process.env.STUDIO_SDK_IMPORTS ?? '[]') as { specifier: string; require: string }[];

/** Where the sandbox reads the SDK's CommonJS entry, and the file Studio replaces. */
export const SDK_ENTRY = '/node_modules/@partylayer/sdk/dist/index.js';

/** The published SDK entry with its subpath imports resolved to relative paths. */
export function resolveSdkImports(source: string): string {
  let out = source;
  for (const { specifier, require } of SDK_IMPORTS) {
    out = out.split(`'${specifier}'`).join(`'${require}'`).split(`"${specifier}"`).join(`"${require}"`);
  }
  return out;
}

/** WalletConnect's package, once the released SDK takes it separately (package-versions.js). */
export const WALLETCONNECT_DEPENDENCY: Record<string, string> = PACKAGE_VERSIONS['@partylayer/adapter-walletconnect']
  ? { '@partylayer/adapter-walletconnect': PACKAGE_VERSIONS['@partylayer/adapter-walletconnect'] }
  : {};

/** Packages a React sandbox installs, at the versions this repository publishes. */
export function reactDependencies(extra: Record<string, string> = {}): Record<string, string> {
  return {
    '@partylayer/react': PACKAGE_VERSIONS['@partylayer/react'],
    '@partylayer/testing': PACKAGE_VERSIONS['@partylayer/testing'],
    '@tanstack/react-query': PACKAGE_VERSIONS['@tanstack/react-query'],
    ...WALLETCONNECT_DEPENDENCY,
    ...extra,
  };
}

/** The Sandpack file map of a React scenario. */
export function reactFiles(app: string): Record<string, { code: string; hidden?: boolean; readOnly?: boolean; active?: boolean }> {
  return {
    '/App.tsx': { code: app, active: true },
    '/studio.ts': { code: STUDIO_BRIDGE_REACT, readOnly: true },
    '/index.tsx': { code: REACT_ENTRY, hidden: true },
    '/styles.css': { code: PREVIEW_STYLES, hidden: true },
  };
}
