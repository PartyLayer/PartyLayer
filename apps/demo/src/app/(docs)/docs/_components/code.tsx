/**
 * A highlighted code window. Shiki has already run at build time (rehype-code
 * in source.config.ts); this only adds the frame: the file name when the fence
 * has a title, and the copy button.
 */
import type { ComponentProps } from 'react';
import styles from '../docs.module.css';
import { CopyButton } from './copy-button';

type PreProps = ComponentProps<'pre'> & { title?: string; allowCopy?: string | boolean };

export function CodeBlock({ title, allowCopy, children, className, style, ...rest }: PreProps) {
  const copy = allowCopy !== 'false' && allowCopy !== false;
  // Shiki's inline background is replaced by the window's ink.
  const preStyle = { ...(style ?? {}) };
  delete preStyle.backgroundColor;
  return (
    <figure className={styles.code}>
      {title ? (
        <figcaption className={styles.codeBar} data-docs-chrome="">
          <span className={styles.codeTitle}>{title}</span>
          {copy && <CopyButton />}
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
