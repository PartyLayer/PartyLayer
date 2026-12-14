/**
 * Stylesheet of the connect modal. Lives with the modal so it ships in the
 * modal's lazy chunk, not in the initial bundle. Reads the `--pl-*` variables
 * written on the overlay (see ui-styles.ts).
 *
 * Layout: a centred panel on wide viewports and a bottom sheet at or below the
 * sheet breakpoint, decided by CSS only (never by user agent). The sheet drops
 * the backdrop blur (expensive on low-end phones) and pads the bottom by the
 * safe-area inset, which is non-zero only when the app sets
 * `<meta name="viewport" content="..., viewport-fit=cover">`.
 */

const SHEET = '@media (max-width:560px),(pointer:coarse) and (max-width:768px)';

const reduced = (rules: string) =>
  `@media (prefers-reduced-motion: reduce){${rules.replace(/%/g, '.pl-root')}}${rules.replace(/%/g, '.pl-reduced')}`;

export const MODAL_STYLE_ID = 'partylayer-ui-modal';

/** Built on first use, so nothing runs at import time and the chunk tree-shakes. */
export const modalCss = (): string => `.pl-overlay{position:fixed;inset:0;z-index:var(--pl-z-overlay);display:flex;align-items:center;justify-content:center;padding:24px;background:var(--pl-overlay);backdrop-filter:blur(var(--pl-overlay-blur));-webkit-backdrop-filter:blur(var(--pl-overlay-blur));font-family:var(--pl-font);color:var(--pl-text);text-align:start;animation:pl-backdrop-in var(--pl-dur-base) ease both}
.pl-overlay.pl-closing{animation:pl-backdrop-out 150ms ease forwards}
@keyframes pl-backdrop-in{from{opacity:0;backdrop-filter:blur(0);-webkit-backdrop-filter:blur(0)}}
@keyframes pl-backdrop-out{to{opacity:0;backdrop-filter:blur(0);-webkit-backdrop-filter:blur(0)}}
@keyframes pl-fade-out{to{opacity:0}}
.pl-panel:focus-visible{outline:none}
.pl-panel{position:relative;display:flex;flex-direction:column;width:var(--pl-modal-width);max-width:100%;max-height:min(680px,calc(100vh - 48px));max-height:min(680px,calc(100dvh - 48px));overflow:hidden;background:var(--pl-bg);border:1px solid var(--pl-border);border-radius:var(--pl-radius-xl);box-shadow:var(--pl-shadow-panel);animation:pl-panel-in var(--pl-dur-slow) var(--pl-ease-pop) both}
.pl-closing .pl-panel{animation:pl-panel-out 150ms cubic-bezier(.4,0,.2,1) forwards}
@keyframes pl-panel-in{from{opacity:0;transform:scale(.96) translateY(8px)}}
@keyframes pl-panel-out{to{opacity:0;transform:scale(.96) translateY(4px)}}
@keyframes pl-sheet-out{to{transform:translateY(100%)}}
.pl-morph{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;transition:height var(--pl-dur-base) var(--pl-ease-standard)}
.pl-view{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;animation:pl-view-in var(--pl-dur-base) var(--pl-ease-enter) backwards}
.pl-view-exit{animation:pl-view-out var(--pl-dur-fast) var(--pl-ease-exit) forwards}
@keyframes pl-view-in{from{opacity:0;transform:translateY(8px)}}
@keyframes pl-view-out{to{opacity:0;transform:translateY(-6px)}}
.pl-hdr{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:20px 24px 12px;flex-shrink:0}
.pl-title{margin:0;font:700 18px/24px var(--pl-font);letter-spacing:-.01em;color:var(--pl-text)}
.pl-title:focus-visible,.pl-status:focus-visible{outline:none}
.pl-flip{display:inline-flex}
[dir=rtl] .pl-flip{transform:scaleX(-1)}
.pl-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:4px 24px 20px}
.pl-center{flex:1 1 auto;min-height:0;overflow-y:auto;padding:4px 24px 28px;text-align:center}
.pl-status{margin:0 0 8px;font:600 17px/24px var(--pl-font);color:var(--pl-text)}
.pl-text{margin:0 auto;max-width:320px;font:400 13px/18px var(--pl-font);color:var(--pl-text-secondary)}
.pl-actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:24px}
.pl-stack{display:flex;flex-direction:column;align-items:center;gap:8px;margin-top:24px}
.pl-search{position:relative;padding:0 24px 12px;flex-shrink:0}
.pl-search svg{position:absolute;inset-inline-start:36px;top:12px;pointer-events:none;color:var(--pl-text-secondary)}
.pl-search input{width:100%;height:40px;margin:0;padding:0 12px;padding-inline-start:36px;border:1px solid var(--pl-border);border-radius:var(--pl-radius-md);background:var(--pl-surface);color:var(--pl-text);font:400 14px/20px var(--pl-font);transition:border-color var(--pl-dur-fast)}
.pl-search input::placeholder{color:var(--pl-text-secondary);opacity:1}
.pl-search input:hover{border-color:var(--pl-border-strong)}
.pl-root .pl-search input:focus-visible{outline-offset:0;border-color:transparent}
.pl-list{display:flex;flex-direction:column;gap:8px}
.pl-sec{display:flex;align-items:center;gap:8px;padding-top:8px;font:600 11px/14px var(--pl-font);letter-spacing:.4px;text-transform:uppercase;color:var(--pl-text-secondary)}
.pl-sec:first-child{padding-top:0}
.pl-sec::after{content:'';flex:1;height:1px;background:var(--pl-border)}
.pl-sec span+span{font-weight:500;opacity:.75}
.pl-row{display:flex;align-items:center;gap:12px;width:100%;min-height:64px;margin:0;padding:12px 16px;border:1px solid var(--pl-border);border-radius:var(--pl-radius-md);background:var(--pl-surface);color:var(--pl-text);font-family:var(--pl-font);text-align:start;cursor:pointer;transition:border-color var(--pl-dur-fast),transform var(--pl-dur-fast) var(--pl-ease-standard),box-shadow var(--pl-dur-fast);animation:pl-row-in 240ms var(--pl-ease-enter) backwards;animation-delay:var(--pl-stagger,0ms)}
.pl-row[data-native]{background-color:var(--pl-native-tint);border-color:var(--pl-native-border)}
.pl-row:hover{background-image:linear-gradient(var(--pl-surface-hover),var(--pl-surface-hover));border-color:var(--pl-border-strong)}
.pl-row:active{transform:scale(.985)}
.pl-row:disabled{cursor:wait;opacity:.6;transform:none}
@keyframes pl-row-in{from{opacity:0;transform:translateY(8px)}}
.pl-row-icon,.pl-row-arrow{display:inline-flex;flex-shrink:0;transition:transform 160ms var(--pl-ease-enter)}
.pl-row-arrow{color:var(--pl-text-secondary)}
.pl-row:hover .pl-row-icon{transform:scale(1.04)}
.pl-row:hover .pl-row-arrow{transform:translateX(3px)}
[dir=rtl] .pl-row-arrow{transform:scaleX(-1)}
[dir=rtl] .pl-row:hover .pl-row-arrow{transform:scaleX(-1) translateX(3px)}
.pl-row-main{flex:1;min-width:0}
.pl-row-name{display:flex;align-items:center;gap:6px;min-width:0}
.pl-row-name>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:600 15px/20px var(--pl-font)}
.pl-row-sub{margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:400 12px/16px var(--pl-font);color:var(--pl-text-secondary)}
.pl-badge{display:inline-flex;align-items:center;height:18px;padding:0 6px;border:1px solid transparent;border-radius:var(--pl-radius-sm);font:600 10px/14px var(--pl-font);letter-spacing:.3px;white-space:nowrap;flex-shrink:0}
.pl-badge-native{background:var(--pl-badge-native-bg);color:var(--pl-badge-native-fg)}
.pl-badge-beta{background:var(--pl-badge-beta-bg);color:var(--pl-badge-beta-fg);border-color:var(--pl-badge-beta-border)}
.pl-badge-detected{color:var(--pl-success);border-color:currentColor}
.pl-badge-last{background:var(--pl-bg);color:var(--pl-text-secondary);border-color:var(--pl-border);text-transform:uppercase;letter-spacing:.4px}
.pl-wicon{display:block;flex-shrink:0;object-fit:contain;border-radius:var(--pl-wicon-r,var(--pl-radius-md))}
.pl-wicon-fb{display:flex;align-items:center;justify-content:center;background:var(--pl-surface);border:1px solid var(--pl-border)}
.pl-wicon-fb::after{content:'';width:50%;height:34%;border-radius:3px;background:var(--pl-text-secondary)}
.pl-skel{display:flex;align-items:center;gap:12px;height:64px;padding:12px 16px;border:1px solid var(--pl-border);border-radius:var(--pl-radius-md);background:var(--pl-surface);position:relative;overflow:hidden}
.pl-skel i,.pl-skel b{display:block;border-radius:var(--pl-radius-sm);background:var(--pl-border)}
.pl-skel i{width:40px;height:40px}
.pl-skel b{width:45%;height:12px}
.pl-skel::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,var(--pl-surface-hover),transparent);transform:translateX(-100%);animation:pl-shimmer 1.2s linear infinite}
@keyframes pl-shimmer{to{transform:translateX(100%)}}
.pl-empty{padding:32px 16px;text-align:center}
.pl-empty-icon{display:flex;align-items:center;justify-content:center;width:48px;height:48px;margin:0 auto 16px;border-radius:var(--pl-radius-lg);background:var(--pl-surface);color:var(--pl-text-secondary)}
.pl-nomatch::before{content:attr(data-text)}
.pl-empty h3{margin:0 0 8px;font:600 15px/20px var(--pl-font);color:var(--pl-text)}
.pl-guide{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;margin-top:4px;padding:12px;border:0;border-radius:var(--pl-radius-md);background:transparent;color:var(--pl-text-secondary);font:500 13px/18px var(--pl-font);cursor:pointer;transition:background-color var(--pl-dur-fast),color var(--pl-dur-fast)}
.pl-guide:hover{background:var(--pl-surface);color:var(--pl-text)}
.pl-foot{display:flex;flex-direction:column;align-items:center;gap:8px;flex-shrink:0;padding:12px 24px 16px;border-top:1px solid var(--pl-border);font-size:12px;line-height:16px;color:var(--pl-text-secondary)}
.pl-disclaimer{max-width:340px;font-size:11px;line-height:1.4;text-align:center}
.pl-attr{display:inline-flex;align-items:center;gap:6px;border-radius:var(--pl-radius-sm);color:var(--pl-text-secondary);text-decoration:none}
.pl-attr:hover{text-decoration:underline}
.pl-attr b{font-weight:600;color:var(--pl-text)}
.pl-spot{position:relative;display:flex;align-items:center;justify-content:center;width:88px;height:88px;margin:8px auto 20px}
.pl-spot>.pl-wicon,.pl-spot>.pl-dim{position:relative;z-index:1}
.pl-ring{position:absolute;inset:0;z-index:2;overflow:visible;pointer-events:none}
.pl-ring rect{fill:none;stroke-width:3}
.pl-ring-track{stroke:var(--pl-border)}
.pl-ring-arc{stroke:var(--pl-primary);stroke-linecap:round;stroke-dasharray:92 213;animation:pl-dash 1.1s linear infinite}
.pl-halo{position:absolute;inset:-42px;border-radius:50%;background:radial-gradient(circle at center,var(--pl-primary) 0%,transparent 62%);filter:blur(24px);pointer-events:none;animation:pl-halo 2.4s cubic-bezier(.4,0,.6,1) infinite}
@keyframes pl-halo{0%,100%{transform:scale(.94);opacity:calc(var(--pl-glow-peak,.18)*.4)}50%{transform:scale(1.08);opacity:var(--pl-glow-peak,.18)}}
.pl-dim{opacity:.7}
.pl-mark{position:absolute;z-index:3;bottom:2px;inset-inline-end:2px;display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;border:3px solid var(--pl-bg);color:#fff}
.pl-pop{animation:pl-pop 200ms var(--pl-ease-pop) 80ms backwards}
.pl-pop-lg{animation:pl-pop 360ms cubic-bezier(.34,1.3,.64,1) 140ms backwards}
@keyframes pl-pop{from{transform:scale(.5);opacity:0}}
.pl-check{stroke-dasharray:26;stroke-dashoffset:26;animation:pl-check 380ms cubic-bezier(.65,0,.35,1) 340ms forwards}
@keyframes pl-check{to{stroke-dashoffset:0}}
.pl-shake{animation:pl-shake 240ms var(--pl-ease-standard)}
@keyframes pl-shake{25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}
.pl-explain{display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;margin:12px auto 0;max-width:380px;font-size:12px;line-height:16px;color:var(--pl-text-secondary)}
.pl-hint{margin:12px auto 0;max-width:300px;font:400 12px/16px var(--pl-font);color:var(--pl-text-secondary);animation:pl-fade-in 400ms both}
.pl-link{display:inline-flex;align-items:center;gap:4px;padding:4px 6px;border:0;border-radius:var(--pl-radius-sm);background:none;color:var(--pl-text-secondary);font:500 12px/16px var(--pl-font);text-decoration:none;cursor:pointer}
.pl-link:hover{color:var(--pl-text);text-decoration:underline}
.pl-qr-name{display:flex;align-items:center;justify-content:center;gap:10px;margin:0 0 16px}
.pl-qr{display:flex;align-items:center;justify-content:center;width:264px;height:264px;max-width:100%;margin:0 auto 12px;padding:16px;background:var(--pl-qr-bg);border:1px solid var(--pl-border);border-radius:var(--pl-radius-lg)}
.pl-qr img{display:block;width:100%;height:100%;object-fit:contain}
.pl-qr-wait{color:#4B5563;font-size:13px;line-height:18px;text-align:center}
.pl-qr-wait .pl-spin{width:28px;height:28px;margin:0 auto 12px;border-width:3px;color:#4B5563}
.pl-mobile-only{display:none!important}
@media (pointer:coarse){.pl-mobile-only{display:inline-flex!important}}
.pl-netrow{display:flex;align-items:center;justify-content:center;gap:8px;margin:0 0 16px;color:var(--pl-text-secondary)}
.pl-note{margin:16px auto 0;max-width:320px;padding:10px 12px;border-radius:var(--pl-radius-md);background:var(--pl-warning-bg);color:var(--pl-warning);font-size:12px;line-height:16px;text-align:start}
.pl-details{margin:12px auto 0;max-width:320px;font-size:12px;color:var(--pl-text-secondary);text-align:start}
.pl-details summary{cursor:pointer;border-radius:var(--pl-radius-sm)}
.pl-details div{margin-top:6px;overflow-wrap:anywhere}
.pl-glyph{display:flex;align-items:center;justify-content:center;width:56px;height:56px;margin:4px auto 16px;border-radius:var(--pl-radius-lg);background:var(--pl-surface);border:1px solid var(--pl-border);color:var(--pl-primary)}
.pl-legend{display:flex;flex-direction:column;gap:10px;margin:20px 0 0;padding:0;list-style:none;text-align:start}
.pl-legend li{display:flex;align-items:flex-start;gap:10px;font-size:13px;line-height:18px;color:var(--pl-text-secondary)}
.pl-legend .pl-badge{margin-top:1px;min-width:64px;justify-content:center}
#console-wallet-connect-placeholder{opacity:0!important;pointer-events:none!important;position:fixed!important;top:-9999px!important;left:-9999px!important}
${SHEET}{.pl-overlay{align-items:flex-end;padding:0;backdrop-filter:none;-webkit-backdrop-filter:none;animation-name:pl-fade-in}.pl-overlay.pl-closing{animation:pl-fade-out 200ms ease forwards}.pl-panel{width:100%;max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);border-width:1px 0 0;border-radius:var(--pl-radius-xl) var(--pl-radius-xl) 0 0;animation:pl-sheet-in var(--pl-dur-sheet) var(--pl-ease-sheet) both}.pl-closing .pl-panel{animation:pl-sheet-out 200ms var(--pl-ease-exit) forwards}.pl-panel>.pl-handle{display:block;margin-bottom:0}.pl-hdr{padding:8px 16px 12px}.pl-search{padding:0 16px 12px}.pl-search svg{inset-inline-start:28px}.pl-body{padding:4px 16px calc(16px + env(safe-area-inset-bottom))}.pl-center{padding:4px 16px calc(24px + env(safe-area-inset-bottom))}.pl-foot{padding:12px 16px calc(16px + env(safe-area-inset-bottom))}.pl-body:has(+.pl-foot){padding-bottom:16px}.pl-qr{width:min(264px,calc(100% - 32px));height:auto;aspect-ratio:1}.pl-mobile-only{display:inline-flex!important}}
${reduced('%.pl-overlay,% .pl-panel,% .pl-view,% .pl-pop,% .pl-pop-lg{animation:pl-fade-in 120ms both!important}%.pl-closing,%.pl-closing .pl-panel,% .pl-view-exit{animation:pl-fade-out 120ms forwards!important}% .pl-row,% .pl-shake,% .pl-skel::after{animation:none!important}% .pl-row,% .pl-row-icon,% .pl-row-arrow,% .pl-morph{transition:none!important}% .pl-row:hover .pl-row-icon,% .pl-row:active{transform:none}% .pl-halo{display:none}% .pl-ring-arc{animation-duration:2.2s!important}% .pl-check{animation:none!important;stroke-dashoffset:0}')}`;
