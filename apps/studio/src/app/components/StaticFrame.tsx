// The workbench frame before Sandpack runs, and the code text before Monaco
// loads: real text in the server HTML (readable, indexable, copyable), laid
// out at the same size as the live frame that replaces it.
import type { ReactNode } from 'react';
import type { ScenarioVariant } from '../scenarios/definitions';

export type PaneView = 'preview' | 'code' | 'console';

export function visibleFiles(variant: ScenarioVariant): string[] {
  return Object.entries(variant.files)
    .filter(([, file]) => !file.hidden)
    .map(([path]) => path)
    .sort((a, b) => (a === variant.activeFile ? -1 : b === variant.activeFile ? 1 : 0));
}

export function fileLabel(path: string): string {
  return path.replace(/^\/(src\/)?/, '');
}

export function StaticCode({ code, label }: { code: string; label: string }) {
  const lines = code.replace(/\n$/, '').split('\n');
  return (
    <pre className="st-static-code" tabIndex={0} aria-label={label}>
      <code>
        {lines.map((line, index) => (
          <span key={index} className="st-static-line">
            {line || ' '}
            {'\n'}
          </span>
        ))}
      </code>
    </pre>
  );
}

export function StaticFrame({
  variant,
  view,
  status,
  actions,
}: {
  variant: ScenarioVariant;
  view: PaneView;
  status: string;
  actions?: ReactNode;
}) {
  const files = visibleFiles(variant);
  const active = variant.activeFile;
  return (
    <>
      <div className="st-pane st-pane--code" data-show={view === 'code' ? 'true' : 'false'}>
        <div className="st-pane-bar">
          <div className="st-files" aria-label="Files">
            {files.map((path) => (
              <span key={path} className="st-file" aria-current={path === active ? 'true' : undefined}>
                {fileLabel(path)}
              </span>
            ))}
          </div>
          <div className="st-pane-actions">{actions}</div>
        </div>
        <div className="st-editor">
          <StaticCode code={variant.files[active].code} label={`${fileLabel(active)} source`} />
        </div>
      </div>
      <div className="st-pane st-pane--preview" data-show={view === 'code' ? 'false' : 'true'}>
        <div className="st-pane-bar">
          <div className="st-files st-preview-tabs">
            <span className="st-file" aria-current={view !== 'console' ? 'true' : undefined}>Preview</span>
            <span className="st-file" aria-current={view === 'console' ? 'true' : undefined}>Console</span>
          </div>
        </div>
        <div className="st-preview-area">
          <p className="st-preview-status" role="status">{status}</p>
        </div>
      </div>
    </>
  );
}
