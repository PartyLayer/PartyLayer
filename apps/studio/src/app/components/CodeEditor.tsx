'use client';

// Monaco, bound to Sandpack's active file: edits recompile the preview. Loaded
// only when the code pane is on screen. Code windows are ink in both themes,
// as on partylayer.xyz.
import Editor, { type BeforeMount } from '@monaco-editor/react';
import { useActiveCode, useSandpack } from '@codesandbox/sandpack-react';
import { useState, type ReactNode } from 'react';

const beforeMount: BeforeMount = (monaco) => {
  monaco.editor.defineTheme('partylayer-ink', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '8b949e', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'ff7b72' },
      { token: 'string', foreground: 'a5d6ff' },
      { token: 'number', foreground: '79c0ff' },
      { token: 'type', foreground: 'ffa657' },
      { token: 'delimiter', foreground: 'c9d1d9' },
      { token: 'tag', foreground: '7ee787' },
      { token: 'attribute.name', foreground: '79c0ff' },
    ],
    colors: {
      'editor.background': '#0d1016',
      'editor.foreground': '#e6edf3',
      'editorLineNumber.foreground': '#8b949e',
      'editorLineNumber.activeForeground': '#e6edf3',
      'editor.lineHighlightBackground': '#ffffff08',
      'editor.selectionBackground': '#ffcc0033',
      'editor.inactiveSelectionBackground': '#ffcc001f',
      'editorCursor.foreground': '#ffcc00',
      'editorIndentGuide.background1': '#ffffff10',
      'editorWidget.background': '#12161d',
      'editorWidget.border': '#ffffff1a',
      'scrollbarSlider.background': '#ffffff1f',
    },
  });
  // The sandbox bundles the real packages; the editor does not, so it checks
  // syntax only and leaves type errors to the gate that compiles these files.
  const ts = monaco.languages.typescript;
  for (const defaults of [ts.typescriptDefaults, ts.javascriptDefaults]) {
    defaults.setCompilerOptions({
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ESNext,
      moduleResolution: ts.ModuleResolutionKind.NodeJs,
      allowNonTsExtensions: true,
      esModuleInterop: true,
    });
    defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
  }
};

function languageOf(path: string): string {
  if (path.endsWith('.vue') || path.endsWith('.html')) return 'html';
  if (path.endsWith('.css')) return 'css';
  if (path.endsWith('.js') || path.endsWith('.jsx')) return 'javascript';
  return 'typescript';
}

export default function CodeEditor({ readOnly, fallback }: { readOnly: boolean; fallback: ReactNode }) {
  const { code, updateCode } = useActiveCode();
  const { sandpack } = useSandpack();
  const path = sandpack.activeFile;
  // Monaco lays itself out over a few frames. It stays hidden over the static
  // code until it has, then replaces it, so nothing visible moves.
  const [ready, setReady] = useState(false);

  return (
    <>
      {!ready && fallback}
      <div className="st-monaco-layer" data-ready={ready ? 'true' : 'false'}>
        <Editor
          key={path}
          path={`file://${path}`}
          language={languageOf(path)}
          theme="partylayer-ink"
          height="100%"
          value={code}
          loading={null}
          onChange={(value) => updateCode(value ?? '')}
          beforeMount={beforeMount}
          onMount={(editor) => {
            // Reveal after Monaco's first layout settles (fonts measured, the
            // resize observer has run), not on its first frame.
            let timer = window.setTimeout(() => setReady(true), 400);
            const sub = editor.onDidLayoutChange(() => {
              window.clearTimeout(timer);
              timer = window.setTimeout(() => setReady(true), 250);
            });
            editor.onDidDispose(() => {
              window.clearTimeout(timer);
              sub.dispose();
            });
          }}
          wrapperProps={{ className: 'st-monaco' }}
          options={{
            readOnly,
            minimap: { enabled: false },
            fontSize: 13,
            lineHeight: 20,
            fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
            padding: { top: 14, bottom: 14 },
            scrollBeyondLastLine: false,
            renderLineHighlight: 'line',
            tabSize: 2,
            automaticLayout: true,
            ariaLabel: `${path.replace(/^\//, '')} editor. Press Control+M, or Control+Shift+M on macOS, to move focus out with Tab.`,
            scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            guides: { indentation: true },
          }}
        />
      </div>
    </>
  );
}
