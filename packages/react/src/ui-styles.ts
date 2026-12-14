'use client';

/**
 * Shared styling for the connect UI: the resolved theme as scoped CSS custom
 * properties, and one stylesheet per surface inserted once per document.
 *
 * The variables are written inline on each root (`.pl-root`: the button, the
 * account menu, the modal overlay), never on `:root`, so two differently themed
 * instances on one page never collide. Hover, press and focus states live in the
 * stylesheet and read those variables, so keyboard users get the same visible
 * affordances as mouse users and no element needs JavaScript hover handlers.
 *
 * To override a variable with plain CSS, target the root and use `!important`
 * (inline custom properties win otherwise), e.g.
 * `.pl-root { --pl-primary: #0F766E !important; }`, or pass the value through
 * the theme object, which needs no `!important`.
 */

import { useInsertionEffect } from 'react';
import type { PartyLayerTheme } from './theme';
import { contrast } from './color';

type Vars = Record<string, string>;

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

/** True when `value` is a CSS length of zero ("0", "0px", "0rem"). */
const isZero = (value: string) => /^0(?:\.0+)?(?:px|rem|em)?$/.test(value.trim());

/** The resolved theme as `--pl-*` custom properties, for one root element. */
export function themeVars(theme: PartyLayerTheme): Vars {
  const c = theme.colors;
  const dark = theme.mode === 'dark';
  const r = theme.borderRadius || '10px';
  const zero = isZero(r);
  const s = theme.shadows ?? {};
  return {
    '--pl-primary': c.primary,
    '--pl-primary-hover': c.primaryHover,
    '--pl-primary-fg': c.primaryForeground ?? '#0B0F1A',
    '--pl-bg': c.background,
    '--pl-surface': c.surface,
    '--pl-surface-hover': c.surfaceHover ?? (dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)'),
    '--pl-overlay': c.overlay,
    '--pl-text': c.text,
    '--pl-text-secondary': c.textSecondary,
    '--pl-border': c.border,
    '--pl-border-strong': c.borderStrong ?? (dark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.18)'),
    '--pl-success': c.success,
    '--pl-success-bg': c.successBg,
    '--pl-error': c.error,
    '--pl-error-bg': c.errorBg,
    '--pl-warning': c.warning,
    '--pl-warning-bg': c.warningBg,
    // WCAG 1.4.11: a focus indicator needs 3:1 against what is next to it.
    '--pl-focus-ring': c.focusRing ?? (contrast(c.primary, c.background) >= 3 ? c.primary : c.text),
    '--pl-badge-native-bg': c.badgeNativeBg ?? 'linear-gradient(135deg,#4f46e5,#7c3aed)',
    '--pl-badge-native-fg': c.badgeNativeFg ?? '#FFFFFF',
    '--pl-native-tint': c.nativeTint ?? (dark ? 'rgba(99,102,241,0.06)' : 'rgba(99,102,241,0.03)'),
    '--pl-native-border': c.nativeBorder ?? (dark ? 'rgba(99,102,241,0.25)' : 'rgba(99,102,241,0.15)'),
    '--pl-badge-beta-bg': c.badgeBetaBg ?? (dark ? 'rgba(245,158,11,0.18)' : 'rgba(245,158,11,0.12)'),
    '--pl-badge-beta-fg': c.badgeBetaFg ?? (dark ? '#fbbf24' : '#92400e'),
    '--pl-badge-beta-border': c.badgeBetaBorder ?? (dark ? 'rgba(245,158,11,0.35)' : 'rgba(245,158,11,0.25)'),
    ...networkVars(theme),
    '--pl-qr-fg': c.qrForeground ?? '#000000',
    '--pl-qr-bg': c.qrBackground ?? '#FFFFFF',
    '--pl-radius-sm': zero ? '0px' : `max(2px, calc(${r} - 4px))`,
    '--pl-radius-md': zero ? '0px' : r,
    '--pl-radius-lg': zero ? '0px' : `calc(${r} + 4px)`,
    '--pl-radius-xl': zero ? '0px' : `calc(${r} + 10px)`,
    '--pl-shadow-panel': s.panel ?? (dark
      ? '0 8px 32px rgba(0,0,0,0.5), 0 24px 80px rgba(0,0,0,0.4)'
      : '0 8px 32px rgba(15,23,42,0.12), 0 24px 80px rgba(15,23,42,0.08)'),
    '--pl-shadow-menu': s.menu ?? (dark
      ? '0 4px 16px rgba(0,0,0,0.3), 0 16px 48px rgba(0,0,0,0.2)'
      : '0 4px 16px rgba(15,23,42,0.08), 0 16px 48px rgba(15,23,42,0.12)'),
    '--pl-shadow-button': s.button ?? '0 1px 2px rgba(15,23,42,0.05)',
    '--pl-shadow-button-hover': s.buttonHover ?? '0 2px 8px rgba(15,23,42,0.10)',
    '--pl-overlay-blur': theme.overlayBlur ?? '5px',
    '--pl-font': theme.fontFamily,
    '--pl-font-mono': theme.fontFamilyMono ?? MONO,
    '--pl-modal-width': theme.modalWidth ?? '440px',
    '--pl-z-overlay': String(theme.zIndex?.overlay ?? 10000),
    '--pl-z-menu': String(theme.zIndex?.menu ?? 1000),
  };
}

/** Network chip colours. Separate so the contrast test can read the defaults. */
export function networkVars(theme: PartyLayerTheme): Vars {
  const c = theme.colors;
  const dark = theme.mode === 'dark';
  return {
    '--pl-network-devnet-bg': c.networkDevnetBg ?? (dark ? '#2E1065' : '#EDE9FE'),
    '--pl-network-devnet-fg': c.networkDevnetFg ?? (dark ? '#DDD6FE' : '#5B21B6'),
    '--pl-network-testnet-bg': c.networkTestnetBg ?? (dark ? '#451A03' : '#FEF3C7'),
    '--pl-network-testnet-fg': c.networkTestnetFg ?? (dark ? '#FCD34D' : '#92400E'),
    '--pl-network-mainnet-bg': c.networkMainnetBg ?? (dark ? '#022C22' : '#D1FAE5'),
    '--pl-network-mainnet-fg': c.networkMainnetFg ?? (dark ? '#6EE7B7' : '#065F46'),
  };
}

/** Root class names: `pl-root`, plus the forced-motion classes the theme asks for. */
export function rootClass(theme: PartyLayerTheme, extra?: string): string {
  const motion = theme.motion === 'reduced' || theme.motion === 'none' ? ' pl-reduced' : '';
  return `pl-root${motion}${theme.motion === 'none' ? ' pl-nomotion' : ''}${extra ? ` ${extra}` : ''}`;
}

/** Whether this theme or the OS asks for reduced motion. Safe on the server. */
export function prefersReducedMotion(theme?: PartyLayerTheme): boolean {
  if (theme?.motion === 'reduced' || theme?.motion === 'none') return true;
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The sheet breakpoint, shared by the modal and the account menu (must match SHEET_MQ in CSS). */
export const SHEET_QUERY = '(max-width: 560px), (pointer: coarse) and (max-width: 768px)';

/** Whether the sheet layout is active now. False on the server. */
export function isSheetLayout(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
    window.matchMedia(SHEET_QUERY).matches === true;
}

/** A canonical network id: devnet / testnet / mainnet, or the input without a canton prefix. */
export function shortNetwork(network: string | undefined | null): string {
  return String(network ?? '').replace(/^canton:(?:da-)?/, '').toLowerCase();
}

// ─── Stylesheets ─────────────────────────────────────────────────────────────

/** Insert a stylesheet once per document. Idempotent across instances and roots. */
export function injectStyles(id: string, css: string | (() => string)): void {
  if (typeof document === 'undefined' || document.getElementById(id)) return;
  const el = document.createElement('style');
  el.id = id;
  el.textContent = typeof css === 'function' ? css() : css;
  document.head.appendChild(el);
}

/** Insert the stylesheet before layout, once per document. */
export function useStyles(id: string, css: string | (() => string)): void {
  useInsertionEffect(() => { injectStyles(id, css); }, [id, css]);
}

/**
 * Reduced-motion rules, written once with `%` standing for the scope. They are
 * emitted twice: under the OS media query and under `.pl-reduced` (theme
 * `motion: 'reduced'`).
 */
const reduced = (rules: string) =>
  `@media (prefers-reduced-motion: reduce){${rules.replace(/%/g, '.pl-root')}}${rules.replace(/%/g, '.pl-reduced')}`;

/**
 * Base tokens, focus ring, buttons, chips, the connect button and the account
 * menu. Part of the initial bundle (the connect button paints on first load).
 */
export const BASE_CSS = `.pl-root{--pl-dur-fast:120ms;--pl-dur-base:200ms;--pl-dur-slow:240ms;--pl-dur-sheet:360ms;--pl-ease-standard:cubic-bezier(.2,0,0,1);--pl-ease-enter:cubic-bezier(.2,.8,.2,1);--pl-ease-exit:cubic-bezier(.4,0,1,1);--pl-ease-pop:cubic-bezier(.34,1.18,.64,1);--pl-ease-sheet:cubic-bezier(.32,.72,0,1);--pl-ease-out:cubic-bezier(.22,1,.36,1);-webkit-tap-highlight-color:transparent}
.pl-root *,.pl-root *::before,.pl-root *::after{box-sizing:border-box}
.pl-root :focus{outline:none}
.pl-root :focus-visible,.pl-root.pl-cb:focus-visible{outline:2px solid var(--pl-focus-ring);outline-offset:2px}
.pl-sr{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@keyframes partylayer-spin{to{transform:rotate(360deg)}}
@keyframes pl-pulse{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--pl-primary) 30%,transparent)}50%{box-shadow:0 0 0 5px color-mix(in srgb,var(--pl-primary) 12%,transparent)}}
@keyframes pl-fade-in{from{opacity:0}}
@keyframes pl-drop-in{from{opacity:0;transform:translateY(-6px) scale(.98)}}
@keyframes pl-sheet-in{from{transform:translateY(100%)}}
@keyframes pl-dash{to{stroke-dashoffset:-305}}
.pl-spin{display:inline-block;width:14px;height:14px;border-radius:50%;border:2px solid color-mix(in srgb,currentColor 25%,transparent);border-top-color:currentColor;animation:partylayer-spin .7s linear infinite;flex-shrink:0}
.pl-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:0 16px;border-radius:var(--pl-radius-md);font:600 14px/20px var(--pl-font);cursor:pointer;text-decoration:none;border:1px solid transparent;transition:background-color var(--pl-dur-fast) var(--pl-ease-standard),border-color var(--pl-dur-fast),color var(--pl-dur-fast),transform var(--pl-dur-fast) var(--pl-ease-standard),box-shadow var(--pl-dur-fast)}
.pl-btn-primary{background:var(--pl-primary);color:var(--pl-primary-fg)}
.pl-btn-primary:hover{background:var(--pl-primary-hover);transform:translateY(-1px);box-shadow:var(--pl-shadow-button-hover)}
.pl-btn-ghost{background:transparent;color:var(--pl-text-secondary);border-color:var(--pl-border)}
.pl-btn-ghost:hover{background:var(--pl-surface);color:var(--pl-text);border-color:var(--pl-border-strong)}
.pl-btn-danger{background:var(--pl-error);color:#fff}
.pl-btn-danger:hover{filter:brightness(1.08)}
.pl-btn:active{transform:scale(.98)}
.pl-btn:disabled{opacity:.6;cursor:wait;transform:none}
.pl-icon-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;flex-shrink:0;border:0;border-radius:var(--pl-radius-md);background:var(--pl-surface);color:var(--pl-text-secondary);cursor:pointer;transition:background-color var(--pl-dur-fast),color var(--pl-dur-fast)}
.pl-icon-btn::before{content:'';position:absolute;inset:-4px}
.pl-icon-btn:hover{background-image:linear-gradient(var(--pl-surface-hover),var(--pl-surface-hover));color:var(--pl-text)}
.pl-chip{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:var(--pl-radius-sm);font:600 12px/16px var(--pl-font);white-space:nowrap;flex-shrink:0;background:var(--pl-surface);color:var(--pl-text-secondary)}
.pl-chip::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor;flex-shrink:0}
.pl-chip[data-net=devnet]{background:var(--pl-network-devnet-bg);color:var(--pl-network-devnet-fg)}
.pl-chip[data-net=testnet]{background:var(--pl-network-testnet-bg);color:var(--pl-network-testnet-fg)}
.pl-chip[data-net=mainnet]{background:var(--pl-network-mainnet-bg);color:var(--pl-network-mainnet-fg)}
.pl-chip-lg{height:40px;padding:0 10px}
@media (max-width:560px){.pl-chip-lg{padding:0 8px}}
.pl-mono{font-family:var(--pl-font-mono)}
.pl-cb{transition:background-color var(--pl-dur-fast) var(--pl-ease-standard),border-color var(--pl-dur-fast),transform var(--pl-dur-fast) var(--pl-ease-standard),box-shadow var(--pl-dur-fast)}
.pl-cb:not(:disabled):hover{--pl-cb-bg:var(--pl-primary-hover);--pl-cb-shadow:var(--pl-shadow-button-hover);transform:translateY(-1px)}
.pl-cb:not(:disabled):active{transform:scale(.98)}
.pl-cb[aria-expanded=true]{--pl-cb-bg:var(--pl-primary-hover);transform:none}
.pl-cb[aria-busy=true]{cursor:wait}
.pl-cb-restoring{animation:pl-pulse 1.5s ease-in-out infinite}
.pl-cb-account:not(:disabled):hover,.pl-cb-account[aria-expanded=true]{--pl-cb-bg:var(--pl-surface);--pl-cb-border:var(--pl-border-strong)}
.pl-cb-wrong:not(:disabled):hover,.pl-cb-wrong[aria-expanded=true]{--pl-cb-bg:var(--pl-error-bg);--pl-cb-border:var(--pl-error)}
.pl-chev{display:inline-flex;transition:transform 180ms var(--pl-ease-standard)}
[aria-expanded=true]>.pl-chev{transform:rotate(180deg)}
.pl-av{position:relative;display:inline-flex;flex-shrink:0;border-radius:50%}
.pl-av-badge{position:absolute;inset-inline-end:-4px;bottom:-4px;display:inline-flex;line-height:0;border-radius:30%}
.pl-av-badge[data-wrong=true]{box-shadow:0 0 0 2px var(--pl-error);border-radius:30%}
.pl-av[data-activity=pending]::after,.pl-av[data-activity=unknown]::after{content:'';position:absolute;inset:-3px;border-radius:50%;border:2px solid var(--pl-warning)}
.pl-av[data-activity=pending]::after{border-color:var(--pl-primary);border-right-color:transparent;border-bottom-color:transparent;animation:partylayer-spin 1.2s linear infinite}

.pl-menu-wrap{position:relative;display:inline-flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:8px;max-width:100%}
.pl-menu{position:absolute;top:calc(100% + 8px);inset-inline-end:0;width:320px;min-width:280px;max-width:calc(100vw - 32px);max-height:min(75vh,600px);overflow-y:auto;z-index:var(--pl-z-menu);background:var(--pl-bg);color:var(--pl-text);border:1px solid var(--pl-border);border-radius:var(--pl-radius-lg);box-shadow:var(--pl-shadow-menu);font-family:var(--pl-font);text-align:start;animation:pl-drop-in 160ms var(--pl-ease-enter);transform-origin:top right}
[dir=rtl] .pl-menu{transform-origin:top left}
.pl-menu-scrim{display:none}
.pl-mhead{display:flex;align-items:center;gap:12px;padding:16px}
.pl-mhint{font:600 15px/20px var(--pl-font);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pl-mfp{display:flex;align-items:center;gap:4px;font-size:12px;line-height:16px;color:var(--pl-text-secondary)}
.pl-mcopy{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;margin:-6px 0;border:0;border-radius:var(--pl-radius-sm);background:transparent;color:var(--pl-text-secondary);cursor:pointer}
.pl-mcopy:hover{background:var(--pl-surface);color:var(--pl-text)}
.pl-mmeta{display:flex;align-items:center;gap:6px;margin-top:4px;font-size:12px;color:var(--pl-text-secondary);min-width:0}
.pl-callout{margin:0 12px 8px;padding:10px 12px;border-radius:var(--pl-radius-md);font:400 12px/16px var(--pl-font)}
.pl-callout-error{background:var(--pl-error-bg);color:var(--pl-error)}
.pl-callout-warning{background:var(--pl-warning-bg);color:var(--pl-warning)}
.pl-callout-neutral{background:var(--pl-surface);color:var(--pl-text)}
.pl-callout-muted{color:var(--pl-text-secondary);padding-top:0}
.pl-callout b{display:block;font-weight:600;margin-bottom:2px}
.pl-linkbtn{display:inline-flex;align-items:center;gap:4px;padding:0;border:0;background:none;color:inherit;font:600 12px/16px var(--pl-font);text-decoration:underline;cursor:pointer}
.pl-mlist{padding:6px;border-top:1px solid var(--pl-border)}
.pl-mi{display:flex;align-items:center;gap:10px;text-decoration:none;width:100%;min-height:40px;padding:8px 12px;border:0;border-radius:var(--pl-radius-sm);background:transparent;color:var(--pl-text);font:500 14px/20px var(--pl-font);text-align:start;cursor:pointer;transition:background-color var(--pl-dur-fast)}
.pl-mi:hover,.pl-mi:focus-visible{background:var(--pl-surface)}
.pl-root .pl-mi:focus-visible{outline-offset:-2px}
.pl-mi[data-tone=success]{color:var(--pl-success)}
.pl-mi[data-tone=danger]{color:var(--pl-error)}
.pl-mi[data-tone=danger]:hover,.pl-mi[data-tone=danger]:focus-visible{background:var(--pl-error-bg)}
.pl-mi>svg{flex-shrink:0;opacity:.85}
.pl-mdiv{height:1px;margin:6px 8px;background:var(--pl-border)}
.pl-confirm{padding:12px}
.pl-confirm p{margin:4px 0 12px;font-size:13px;line-height:18px;color:var(--pl-text-secondary)}
.pl-confirm .pl-btn{width:100%;margin-top:8px}
.pl-menu[data-flip]{inset-inline-end:auto;inset-inline-start:0;transform-origin:top left}
[dir=rtl] .pl-menu[data-flip]{transform-origin:top right}
.pl-cb-new{--pl-cb-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 1px 2px rgba(15,23,42,.14),0 8px 20px -8px color-mix(in srgb,var(--pl-primary) 70%,transparent);border-radius:calc(var(--pl-radius-md)*1.4)!important;background-image:linear-gradient(180deg,rgba(255,255,255,.14),rgba(255,255,255,0))}
.pl-cb-new:not(:disabled):hover{--pl-cb-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 2px 4px rgba(15,23,42,.12),0 12px 28px -8px color-mix(in srgb,var(--pl-primary) 75%,transparent)}
.pl-cb-account.pl-cb-new{animation:pl-pill-in 260ms var(--pl-ease-out);--pl-cb-bg:var(--pl-bg);--pl-cb-shadow:0 1px 2px rgba(15,23,42,.06),0 4px 14px -6px rgba(15,23,42,.18);background-image:none;font-weight:600!important}
.pl-cb-account.pl-cb-new:not(:disabled):hover{--pl-cb-shadow:0 2px 4px rgba(15,23,42,.08),0 10px 24px -10px rgba(15,23,42,.3)}
.pl-cb-account.pl-cb-new .pl-av{box-shadow:0 0 0 2px var(--pl-bg),0 0 0 3px color-mix(in srgb,var(--pl-text) 10%,transparent)}
:is(.pl-l-compact,.pl-l-wide) .pl-chip-lg{gap:8px;padding:0 14px 0 6px;border-radius:calc(var(--pl-radius-md)*1.4);font:600 13px/1 var(--pl-font);background:var(--pl-bg);color:var(--pl-text);box-shadow:0 0 0 1px var(--pl-border),0 1px 2px rgba(15,23,42,.06),0 4px 14px -6px rgba(15,23,42,.18)}
:is(.pl-l-compact,.pl-l-wide) .pl-net-glyph{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:30%}
:is(.pl-l-compact,.pl-l-wide) .pl-chip-lg[data-net=devnet] .pl-net-glyph{background:var(--pl-network-devnet-bg);color:var(--pl-network-devnet-fg)}
:is(.pl-l-compact,.pl-l-wide) .pl-chip-lg[data-net=testnet] .pl-net-glyph{background:var(--pl-network-testnet-bg);color:var(--pl-network-testnet-fg)}
:is(.pl-l-compact,.pl-l-wide) .pl-chip-lg[data-net=mainnet] .pl-net-glyph{background:var(--pl-network-mainnet-bg);color:var(--pl-network-mainnet-fg)}
.pl-net-glyph{display:none}
:is(.pl-l-compact,.pl-l-wide) .pl-chip::before{display:none}
:is(.pl-l-compact,.pl-l-wide) .pl-chip-lg{animation:pl-pill-in 260ms var(--pl-ease-out)}
@keyframes pl-pill-in{from{opacity:0;transform:scale(.96)}}
.pl-cb-balance{padding-inline-start:10px;margin-inline-start:2px;border-inline-start:1px solid var(--pl-border);color:var(--pl-text-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}
.pl-cb-new.pl-cb-restoring{position:relative;overflow:hidden;animation:none;opacity:1!important;--pl-cb-bg:var(--pl-surface);--pl-cb-shadow:none;background-image:none;color:var(--pl-text-secondary)!important}
.pl-cb-new.pl-cb-restoring::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--pl-bg) 70%,transparent),transparent);transform:translateX(-100%);animation:pl-sweep 1.4s var(--pl-ease-standard) infinite}
@keyframes pl-sweep{to{transform:translateX(100%)}}
.pl-skel-av{width:24px;height:24px;margin-inline-start:-8px;border-radius:50%;background:color-mix(in srgb,var(--pl-text) 12%,transparent);flex-shrink:0}
.pl-handle{display:none;width:36px;height:4px;margin:8px auto 8px;border-radius:2px;background:var(--pl-border-strong)}
@media (max-width:560px),(pointer:coarse) and (max-width:768px){.pl-menu{position:fixed;inset:auto 0 0 0;top:auto;width:100%;max-width:none;max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);border-radius:var(--pl-radius-xl) var(--pl-radius-xl) 0 0;padding-bottom:env(safe-area-inset-bottom);animation:pl-sheet-in var(--pl-dur-sheet) var(--pl-ease-sheet)}.pl-menu-scrim{display:block;position:fixed;inset:0;z-index:var(--pl-z-menu);background:var(--pl-overlay);animation:pl-fade-in var(--pl-dur-base)}.pl-menu .pl-handle{display:block}}
${reduced('% .pl-cb-account.pl-cb-new,% .pl-chip-lg,% .pl-cb-restoring::after{animation:none!important}% .pl-cb,% .pl-chev,% .pl-btn,% .pl-mi{transition:none!important;transform:none!important}% .pl-cb-restoring{animation:none}% .pl-menu,% .pl-menu-scrim{animation:pl-fade-in 120ms!important}% .pl-av::after,% .pl-spin{animation-duration:2.4s!important}')}
.pl-nomotion *,.pl-nomotion{transition:none!important;animation-duration:0s!important}`;

export const BASE_STYLE_ID = 'partylayer-ui-base';
