/**
 * A highlighted code window. Shiki has already run at build time (rehype-code
 * in source.config.ts); this adds the frame: a bar with the file name (or the
 * language when the fence has no title), the language tag and the copy
 * button. Line numbers are CSS counters, so copied code never contains them.
 */
import { Children, isValidElement, type ComponentProps, type ReactElement } from 'react';
import styles from '../docs.module.css';
import { CopyButton } from './copy-button';
import { FileIcon, TerminalIcon } from './icons';

type PreProps = ComponentProps<'pre'> & { title?: string; allowCopy?: string | boolean };

const SHELL = new Set(['bash', 'sh', 'shell', 'zsh', 'console']);
const LANGUAGE_NAMES: Record<string, string> = { tsx: 'TSX', ts: 'TS', typescript: 'TS', jsx: 'JSX', js: 'JS', javascript: 'JS', json: 'JSON', bash: 'SH', sh: 'SH', shell: 'SH', css: 'CSS', html: 'HTML', vue: 'VUE', yaml: 'YAML', md: 'MD', mdx: 'MDX' };

function languageOf(children: PreProps['children']): string | undefined {
  const code = Children.toArray(children).find(isValidElement) as ReactElement<{ className?: string }> | undefined;
  return /language-([\w-]+)/.exec(code?.props.className ?? '')?.[1];
}

export function CodeBlock({ title, allowCopy, children, className, style, ...rest }: PreProps) {
  const copy = allowCopy !== 'false' && allowCopy !== false;
  const lang = languageOf(children);
  const shell = lang ? SHELL.has(lang) : false;
  const label = title ?? (shell ? 'Terminal' : undefined);
  // Shiki's inline background is replaced by the window's ink.
  const preStyle = { ...(style ?? {}) };
  delete preStyle.backgroundColor;
  return (
    <figure className={styles.code} data-lang={lang}>
      {label || lang ? (
        <figcaption className={styles.codeBar} data-docs-chrome="" data-auto={title ? undefined : ''}>
          <span className={styles.codeTitle}>{shell ? <TerminalIcon /> : <FileIcon />}{label ?? LANGUAGE_NAMES[lang!] ?? lang}</span>
          {lang && label && <span className={styles.codeLang}>{LANGUAGE_NAMES[lang] ?? lang}</span>}
          {copy && <CopyButton withLabel />}
        </figcaption>
      ) : (
        copy && <CopyButton floating />
      )}
      <pre {...rest} className={className} style={preStyle} tabIndex={0}>
        {children}
      </pre>
    </figure>
  );
}
