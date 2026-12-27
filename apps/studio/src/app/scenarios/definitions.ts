// The runnable side of each scenario: the Sandpack template, files and
// packages per variant. gate:studio-scenarios typechecks every visible file
// here against packages/*/src (scripts/gate/studio-scenarios.mjs).
import { CONNECT_APP } from './code/connect';
import { SIGN_APP } from './code/sign';
import { SUBMIT_APP } from './code/submit';
import { RECONNECT_APP, DISCONNECT_APP } from './code/session';
import { REACT_QUERY_APP } from './code/reactQuery';
import {
  FRAMEWORK_REACT_APP,
  FRAMEWORK_VANILLA_HTML,
  FRAMEWORK_VANILLA_INDEX,
  FRAMEWORK_VUE_APP,
  FRAMEWORK_VUE_CLIENT,
  FRAMEWORK_VUE_MAIN,
} from './code/frameworks';
import { PACKAGE_VERSIONS } from './versions';
import { PREVIEW_STYLES, STUDIO_BRIDGE_JS, STUDIO_BRIDGE_TS, WALLETCONNECT_DEPENDENCY, reactDependencies, reactFiles } from './sandbox';

export type SandpackTemplate = 'react-ts' | 'vue' | 'vanilla-ts';

export interface SandpackFile {
  code: string;
  hidden?: boolean;
  readOnly?: boolean;
  active?: boolean;
}

export interface ScenarioVariant {
  key: string;
  label: string;
  template: SandpackTemplate;
  files: Record<string, SandpackFile>;
  dependencies: Record<string, string>;
  /** The file the editor opens on. */
  activeFile: string;
}

const react = (app: string, extra?: Record<string, string>): ScenarioVariant => ({
  key: 'react',
  label: 'React',
  template: 'react-ts',
  files: reactFiles(app),
  dependencies: reactDependencies(extra),
  activeFile: '/App.tsx',
});

const VUE: ScenarioVariant = {
  key: 'vue',
  label: 'Vue',
  template: 'vue',
  files: {
    '/src/App.vue': { code: FRAMEWORK_VUE_APP, active: true },
    '/src/main.js': { code: FRAMEWORK_VUE_MAIN },
    '/src/partylayer.js': { code: FRAMEWORK_VUE_CLIENT },
    '/src/studio.js': { code: STUDIO_BRIDGE_JS, readOnly: true },
    '/src/styles.css': { code: PREVIEW_STYLES, hidden: true },
  },
  dependencies: {
    '@partylayer/vue': PACKAGE_VERSIONS['@partylayer/vue'],
    '@partylayer/sdk': PACKAGE_VERSIONS['@partylayer/sdk'],
    '@partylayer/testing': PACKAGE_VERSIONS['@partylayer/testing'],
    '@tanstack/vue-query': PACKAGE_VERSIONS['@tanstack/vue-query'],
    vue: PACKAGE_VERSIONS.vue,
    ...WALLETCONNECT_DEPENDENCY,
  },
  activeFile: '/src/App.vue',
};

const VANILLA: ScenarioVariant = {
  key: 'vanilla',
  label: 'Vanilla',
  template: 'vanilla-ts',
  files: {
    '/index.ts': { code: FRAMEWORK_VANILLA_INDEX, active: true },
    '/studio.ts': { code: STUDIO_BRIDGE_TS, readOnly: true },
    '/styles.css': { code: PREVIEW_STYLES, hidden: true },
    '/index.html': { code: FRAMEWORK_VANILLA_HTML, hidden: true },
  },
  dependencies: {
    '@partylayer/sdk': PACKAGE_VERSIONS['@partylayer/sdk'],
    '@partylayer/testing': PACKAGE_VERSIONS['@partylayer/testing'],
    ...WALLETCONNECT_DEPENDENCY,
  },
  activeFile: '/index.ts',
};

export const DEFINITIONS: Record<string, ScenarioVariant[]> = {
  connect: [react(CONNECT_APP)],
  'sign-message': [react(SIGN_APP)],
  'submit-transaction': [react(SUBMIT_APP)],
  'session-reconnect': [react(RECONNECT_APP)],
  'session-disconnect': [react(DISCONNECT_APP)],
  'react-query': [
    react(REACT_QUERY_APP, {
      '@tanstack/react-query-devtools': PACKAGE_VERSIONS['@tanstack/react-query-devtools'],
    }),
  ],
  frameworks: [react(FRAMEWORK_REACT_APP), VUE, VANILLA],
};

/** The variants of a scenario; the first is the default. */
export function variantsOf(slug: string): ScenarioVariant[] {
  const variants = DEFINITIONS[slug];
  if (!variants) throw new Error(`No Studio scenario named ${slug}`);
  return variants;
}
