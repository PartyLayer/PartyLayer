'use client';

import { useState } from 'react';

function LinkIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 007.07 0l3-3a5 5 0 00-7.07-7.07l-1.5 1.5" />
      <path d="M14 11a5 5 0 00-7.07 0l-3 3a5 5 0 007.07 7.07l1.5-1.5" />
    </svg>
  );
}

/** Copies the page URL, which carries the framework and the wallet answers. */
export function CopyLinkButton() {
  const [copied, setCopied] = useState(false);
  async function onCopy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      window.prompt('Copy this link', window.location.href);
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }
  return (
    <button type="button" className="st-button" onClick={onCopy}>
      <LinkIcon />
      <span aria-hidden={copied}>{copied ? 'Link copied' : 'Copy link'}</span>
      <span className="st-sr-only" role="status">{copied ? 'Link copied' : ''}</span>
    </button>
  );
}
