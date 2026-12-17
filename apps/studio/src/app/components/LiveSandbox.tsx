'use client';

// Sandpack, running the scenario: the editable code, the live preview and the
// preview's console. Loaded by Workbench after the first paint.
import {
  SandpackConsole,
  SandpackPreview,
  SandpackProvider,
  UnstyledOpenInCodeSandboxButton,
  useActiveCode,
  useSandpack,
  useSandpackNavigation,
  type SandpackTheme,
} from '@codesandbox/sandpack-react';
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ScenarioVariant } from '../scenarios/definitions';
import { SDK_ENTRY } from '../scenarios/sandbox';
import { loadSdkEntry } from './sdk-entry';
import { fileLabel, StaticCode, StaticFrame, visibleFiles, type PaneView } from './StaticFrame';
import type { Theme } from './theme';

const CodeEditor = dynamic(() => import('./CodeEditor'), { ssr: false });

const FONT = {
  body: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, Roboto, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
  size: '13px',
  lineHeight: '20px',
};

const SYNTAX = {
  plain: '#e6edf3',
  comment: { color: '#8b949e', fontStyle: 'italic' as const },
  keyword: '#ff7b72',
  tag: '#7ee787',
  punctuation: '#c9d1d9',
  definition: '#d2a8ff',
  property: '#79c0ff',
  static: '#79c0ff',
  string: '#a5d6ff',
};

// Sandpack's own surfaces (preview frame, console, loading state) in Studio's palette.
const SANDPACK_THEME: Record<Theme, SandpackTheme> = {
  light: {
    colors: {
      surface1: '#ffffff',
      surface2: '#eceef2',
      surface3: '#f3f4f6',
      disabled: '#8f96a3',
      base: '#3d4452',
      clickable: '#5b6270',
      hover: '#0b0f1a',
      accent: '#806000',
      error: '#b42318',
      errorSurface: '#fdecea',
      warning: '#8a5a00',
      warningSurface: '#fff5cc',
    },
    syntax: SYNTAX,
    font: FONT,
  },
  dark: {
    colors: {
      surface1: '#131519',
      surface2: '#1f2228',
      surface3: '#181a1f',
      disabled: '#6b7280',
      base: '#b4bac5',
      clickable: '#8f96a3',
      hover: '#f4f5f7',
      accent: '#ffd43b',
      error: '#ff9b8f',
      errorSurface: 'rgba(255, 155, 143, 0.12)',
      warning: '#ffd43b',
      warningSurface: 'rgba(255, 212, 59, 0.12)',
    },
    syntax: SYNTAX,
    font: FONT,
  },
};

/**
 * Where the bundler reads the @partylayer scope. In production that is
 * Studio's own /npm route. A sandbox on a public origin cannot reach a
 * loopback server without a Local Network Access prompt, so a local run of
 * Studio reads the scope from npmmirror, a public npm mirror that answers
 * CORS preflights.
 */
function scopeRegistry(): string {
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
  return loopback ? 'https://registry.npmmirror.com' : `${window.location.origin}/npm`;
}

/** True when the panes have room to sit side by side (mirrors the CSS container query). */
function useSplit(ref: React.RefObject<HTMLDivElement | null>): boolean {
  const [split, setSplit] = useState(false);
  useEffect(() => {
    const node = ref.current?.closest('.st-panes');
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setSplit(entry.contentRect.width >= 880));
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return split;
}

function CopyButton({ label, getText, done = 'Copied' }: { label: string; getText: () => string; done?: string }) {
  const [copied, setCopied] = useState(false);
  async function onCopy() {
    const text = getText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }
  return (
    <button type="button" className="st-pane-button" onClick={onCopy}>
      <span aria-hidden={copied}>{copied ? done : label}</span>
      <span className="st-sr-only" role="status">{copied ? done : ''}</span>
    </button>
  );
}

function CodePane({ show, split, variant }: { show: boolean; split: boolean; variant: ScenarioVariant }) {
  const { sandpack } = useSandpack();
  const { code } = useActiveCode();
  const [wanted, setWanted] = useState(false);
  const visible = split || show;

  // Monaco loads when the code is on screen, once, after the browser is idle.
  useEffect(() => {
    if (!visible || wanted) return;
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) idle(() => setWanted(true), { timeout: 1500 });
    else window.setTimeout(() => setWanted(true), 400);
  }, [visible, wanted]);

  const files = visibleFiles(variant);
  const active = sandpack.activeFile;
  const edited = Object.entries(sandpack.files).some(
    ([path, file]) => variant.files[path] && variant.files[path].code !== file.code,
  );
  const readOnly = Boolean(variant.files[active]?.readOnly);
  const fallback = <StaticCode code={code} label={`${fileLabel(active)} source`} />;

  return (
    <div className="st-pane st-pane--code" data-show={show ? 'true' : 'false'}>
      <div className="st-pane-bar">
        <div className="st-files" role="group" aria-label="Files">
          {files.map((path) => (
            <button
              key={path}
              type="button"
              className="st-file"
              aria-current={path === active ? 'true' : undefined}
              onClick={() => sandpack.setActiveFile(path)}
            >
              {fileLabel(path)}
            </button>
          ))}
        </div>
        <div className="st-pane-actions">
          <CopyButton label="Copy code" getText={() => sandpack.files[active]?.code ?? code} />
          <button type="button" className="st-pane-button" onClick={() => sandpack.resetAllFiles()} disabled={!edited}>
            Reset
          </button>
          <UnstyledOpenInCodeSandboxButton className="st-pane-button st-hide-narrow">
            CodeSandbox
          </UnstyledOpenInCodeSandboxButton>
        </div>
      </div>
      <div className="st-editor">
        {wanted ? <CodeEditor readOnly={readOnly} fallback={fallback} /> : fallback}
      </div>
      {readOnly && <p className="st-editor-note">Read only: Studio wiring your app does not need.</p>}
    </div>
  );
}

function PreviewPane({
  view,
  onView,
  children,
}: {
  view: PaneView;
  onView: (view: PaneView) => void;
  children: ReactNode;
}) {
  const { refresh } = useSandpackNavigation();
  return (
    <div className="st-pane st-pane--preview" data-show={view === 'code' ? 'false' : 'true'}>
      <div className="st-pane-bar">
        <div className="st-files st-preview-tabs" role="group" aria-label="Preview or console">
          <button type="button" className="st-file" aria-pressed={view !== 'console'} onClick={() => onView('preview')}>
            Preview
          </button>
          <button type="button" className="st-file" aria-pressed={view === 'console'} onClick={() => onView('console')}>
            Console
          </button>
        </div>
        <div className="st-pane-actions">
          <button type="button" className="st-pane-button" onClick={() => refresh()}>
            Reload preview
          </button>
        </div>
      </div>
      {children}
    </div>
  );
}

export function LiveSandbox({
  variant,
  theme,
  view,
  onView,
}: {
  variant: ScenarioVariant;
  theme: Theme;
  view: PaneView;
  onView: (view: PaneView) => void;
}) {
  // The SDK entry with its subpath imports resolved (see sdk-entry.ts);
  // undefined while it loads, null if it could not be read.
  const [sdkEntry, setSdkEntry] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadSdkEntry().then((entry) => live && setSdkEntry(entry));
    return () => {
      live = false;
    };
  }, []);
  if (sdkEntry === undefined) {
    return <StaticFrame variant={variant} view={view} status="Starting the sandbox" />;
  }
  return <Sandbox variant={variant} theme={theme} view={view} onView={onView} sdkEntry={sdkEntry} />;
}

function Sandbox({
  variant,
  theme,
  view,
  onView,
  sdkEntry,
}: {
  variant: ScenarioVariant;
  theme: Theme;
  view: PaneView;
  onView: (view: PaneView) => void;
  sdkEntry: string | null;
}) {
  const marker = useRef<HTMLDivElement>(null);
  const split = useSplit(marker);
  const files = useMemo(
    () => (sdkEntry ? { ...variant.files, [SDK_ENTRY]: { code: sdkEntry, hidden: true } } : variant.files),
    [variant.files, sdkEntry],
  );
  return (
    <SandpackProvider
      template={variant.template}
      files={files}
      customSetup={{
        dependencies: variant.dependencies,
        // The @partylayer scope and the 5N Loop SDK (@fivenorth) come from the
        // npm registry, through Studio's own /npm route (see
        // app/npm/[...path]/route.ts), not from CodeSandbox's prebuilt package
        // cache or the public CDN: a new release can lag or fail there, and a
        // slow Loop SDK left Loop out of the picker. Everything else still
        // comes from the cache.
        npmRegistries: [
          {
            enabledScopes: ['@partylayer', '@fivenorth'],
            limitToScopes: true,
            registryUrl: scopeRegistry(),
            proxyEnabled: false,
          },
        ],
      }}
      theme={SANDPACK_THEME[theme]}
      options={{
        activeFile: variant.activeFile,
        visibleFiles: visibleFiles(variant),
        recompileMode: 'delayed',
        recompileDelay: 600,
      }}
    >
      <div ref={marker} hidden />
      <CodePane show={view === 'code'} split={split} variant={variant} />
      <PreviewPane view={view} onView={onView}>
        <div className="st-preview-area" data-hidden={view === 'console' ? 'true' : 'false'}>
          <SandpackPreview
            className="st-sandpack-preview"
            showOpenInCodeSandbox={false}
            showRefreshButton={false}
            showRestartButton={false}
            showSandpackErrorOverlay
          />
        </div>
        <div className="st-console-area" data-hidden={view === 'console' ? 'false' : 'true'}>
          <SandpackConsole className="st-sandpack-console" showHeader={false} resetOnPreviewRestart />
        </div>
      </PreviewPane>
    </SandpackProvider>
  );
}
