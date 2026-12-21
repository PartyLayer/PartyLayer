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

/**
 * The compact and wide layouts (`layout` prop). Written once with `@N` standing
 * for both, `@C` for compact and `@W` for wide; scoped by the class on the
 * overlay, so the base look is untouched.
 */
const layoutCss = (): string => `@N{--pl-m-fast:150ms;--pl-m-base:220ms;--pl-m-slow:320ms;--pl-m-out:cubic-bezier(.22,1,.36,1);--pl-m-in:cubic-bezier(.4,0,1,1)}
@N.pl-overlay{animation:pl-fade-in var(--pl-m-base) linear both}
@N.pl-overlay.pl-closing{animation:pl-fade-out var(--pl-m-fast) linear forwards}
@N .pl-panel{border-color:color-mix(in srgb,var(--pl-border) 55%,transparent);border-radius:calc(var(--pl-radius-xl)*1.2);animation:pl-rise var(--pl-m-slow) var(--pl-m-out) both;will-change:transform,opacity}
@N.pl-closing .pl-panel{animation:pl-sink var(--pl-m-fast) var(--pl-m-in) forwards}
@keyframes pl-rise{from{opacity:0;transform:translateY(12px) scale(.97)}}
@keyframes pl-sink{to{opacity:0;transform:translateY(6px) scale(.98)}}
@N .pl-morph{transition:height var(--pl-m-slow) var(--pl-m-out)}
@N .pl-view{animation:pl-view-in2 var(--pl-m-base) var(--pl-m-out) 40ms backwards}
@N .pl-view-exit{animation:pl-fade-out var(--pl-m-fast) linear forwards}
@keyframes pl-view-in2{from{opacity:0;transform:translateY(4px)}}
@N .pl-swap{display:inline-flex;align-items:center;gap:8px;animation:pl-swap var(--pl-m-base) var(--pl-m-out)}
@keyframes pl-swap{from{opacity:0;transform:scale(.9)}}
@N .pl-hdr-end{justify-content:flex-end;padding:14px 14px 0}
@N .pl-icon-btn{width:34px;height:34px;border-radius:50%;background:color-mix(in srgb,var(--pl-text) 6%,transparent)}
@N .pl-icon-btn:hover{background:color-mix(in srgb,var(--pl-text) 11%,transparent)}
@N .pl-title{font:700 20px/26px var(--pl-font);letter-spacing:-.02em}
@N .pl-status{font:700 20px/26px var(--pl-font);letter-spacing:-.015em;margin-bottom:6px}
@N .pl-text{font:400 14px/20px var(--pl-font);max-width:300px}
@N .pl-brand{display:flex;flex-direction:column;align-items:center;gap:6px;padding:0 24px 18px;text-align:center}
@N .pl-brand-icon{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;overflow:hidden;border-radius:30%;background:linear-gradient(145deg,color-mix(in srgb,var(--pl-primary) 22%,var(--pl-bg)),color-mix(in srgb,var(--pl-primary) 8%,var(--pl-bg)));color:color-mix(in srgb,var(--pl-primary) 70%,var(--pl-text));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--pl-primary) 22%,transparent)}
@N .pl-brand-icon img{display:block;width:100%;height:100%;object-fit:cover}
@N .pl-brand-icon:has(img){background:none;box-shadow:0 1px 2px rgba(15,23,42,.08),0 6px 16px -8px rgba(15,23,42,.25)}
@N .pl-brand .pl-brand-icon{margin-bottom:8px}
@N .pl-brand-app{font:600 12px/16px var(--pl-font);letter-spacing:.06em;text-transform:uppercase;color:var(--pl-text-secondary)}
@N .pl-search{padding:0 20px 14px}
@N .pl-search svg{inset-inline-start:34px;top:14px}
@N .pl-search input{height:44px;border-radius:14px;border-color:transparent;background:color-mix(in srgb,var(--pl-text) 5%,var(--pl-bg));font-size:15px}
@N .pl-body{padding:2px 20px 18px}
@N .pl-list{gap:8px}
@N .pl-sec{padding:10px 4px 2px;font:600 12px/16px var(--pl-font);letter-spacing:.02em;text-transform:none}
@N .pl-sec::after{display:none}
@N .pl-sec span+span{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:9px;background:color-mix(in srgb,var(--pl-text) 7%,transparent);font-size:11px;opacity:1}
@N .pl-row{position:relative;min-height:68px;padding:12px 14px 12px 12px;gap:14px;border-color:transparent;border-radius:18px;background:color-mix(in srgb,var(--pl-text) 4%,var(--pl-bg));transition:background-color var(--pl-m-fast),border-color var(--pl-m-fast),transform var(--pl-m-fast) var(--pl-m-out),box-shadow var(--pl-m-base);animation-timing-function:var(--pl-m-out)}
@N .pl-row:hover{background-image:none;background-color:var(--pl-bg);border-color:color-mix(in srgb,var(--pl-primary) 35%,var(--pl-border));box-shadow:0 1px 2px rgba(15,23,42,.04),0 6px 18px -6px color-mix(in srgb,var(--pl-primary) 30%,transparent)}
@N .pl-row[data-emphasis]{background:var(--pl-bg);border-color:color-mix(in srgb,var(--pl-primary) 50%,var(--pl-border));box-shadow:0 0 0 3px color-mix(in srgb,var(--pl-primary) 14%,transparent)}
@N .pl-row:not(:disabled):hover{transform:translateY(-1px)}
@N .pl-row:not(:disabled):active{transform:scale(.985);transition-duration:80ms}
@N .pl-row-icon{filter:drop-shadow(0 1px 2px rgba(15,23,42,.12))}
@N .pl-row:hover .pl-row-icon{transform:scale(1.04)}
@N .pl-row-name>span:first-child{font:600 16px/22px var(--pl-font);letter-spacing:-.01em}
@N .pl-row-sub{font-size:12.5px;margin-top:1px}
@N .pl-row-arrow{opacity:.45;transition:opacity 160ms,transform 160ms var(--pl-ease-enter)}
@N .pl-row:hover .pl-row-arrow{opacity:1}
@N .pl-row-chips{display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0}
@N .pl-status-chip{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 9px;border-radius:11px;font:600 11px/14px var(--pl-font);white-space:nowrap}
@N .pl-status-chip[data-kind=last]{border:0;text-transform:none;letter-spacing:0;background:color-mix(in srgb,var(--pl-primary) 16%,var(--pl-bg));color:var(--pl-text);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--pl-primary) 35%,transparent)}
@N .pl-status-chip[data-kind=detected]{background:none;padding:0;height:auto;color:var(--pl-text-secondary);font-weight:500;font-size:11.5px;letter-spacing:0}
@N .pl-row-chips[data-detected-only]{margin-inline-start:-4px}
@N .pl-row-chips[data-detected-only]+.pl-row-arrow{margin-inline-start:-8px}
@N 
@N .pl-badge{height:19px;border-radius:6px}
@N .pl-guide{justify-content:space-between;margin-top:6px;padding:14px 16px;border:1px dashed color-mix(in srgb,var(--pl-text) 16%,transparent);border-radius:16px;font-size:14px}
@N .pl-guide>bdi{flex:1;text-align:start}
@N .pl-guide:hover{border-style:solid;background:color-mix(in srgb,var(--pl-text) 4%,var(--pl-bg))}
@N .pl-foot{padding:12px 20px 14px;border-top-color:color-mix(in srgb,var(--pl-border) 70%,transparent);background:color-mix(in srgb,var(--pl-text) 2%,var(--pl-bg))}
@N .pl-skel{height:68px;border:0;border-radius:18px;background:color-mix(in srgb,var(--pl-text) 4%,var(--pl-bg))}
@N .pl-skel i{width:44px;height:44px;border-radius:12px}
@N .pl-center{padding:0 24px 26px}
@N .pl-actions{margin-top:22px}
@N .pl-actions .pl-btn,@N .pl-stack .pl-btn{min-height:44px;padding:0 20px;border-radius:14px;font-size:15px}
@N .pl-btn-wide{min-width:220px}
@N .pl-stage{position:relative;display:flex;align-items:center;justify-content:center;width:112px;height:112px;margin:4px auto 18px}
@N .pl-stage-icon{position:relative;z-index:1;display:inline-flex;border-radius:24px;box-shadow:0 10px 28px -12px rgba(15,23,42,.4)}
@N .pl-stage-icon .pl-wicon{border-radius:24px}
@N .pl-trace{position:absolute;top:50%;left:50%;width:100px;height:100px;margin:-50px 0 0 -50px;padding:3px;border-radius:31px;overflow:hidden;background:color-mix(in srgb,var(--pl-text) 9%,transparent);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);mask-composite:exclude;transition:background-color var(--pl-m-base)}
@N .pl-trace i{position:absolute;inset:-40%;opacity:0;background:conic-gradient(from 0deg,transparent 0 55%,color-mix(in srgb,var(--pl-primary) 35%,transparent) 75%,var(--pl-primary) 100%);transition:opacity var(--pl-m-base)}
@N [data-tone=active] .pl-trace i{opacity:1;animation:partylayer-spin 1.3s linear infinite;will-change:transform}
@N [data-tone=error] .pl-trace{background:var(--pl-error)}
@N [data-tone=warning] .pl-trace{background:var(--pl-warning)}
@N [data-tone=success] .pl-trace{background:var(--pl-success)}
@N [data-tone=success] .pl-stage-icon{animation:pl-settle var(--pl-m-slow) var(--pl-m-out)}
@keyframes pl-settle{from{transform:scale(.94)}}
@N .pl-pop,@N .pl-pop-lg{animation-timing-function:var(--pl-m-out)}
@N .pl-check{animation:none;stroke-dashoffset:0}
@N .pl-stage .pl-mark{bottom:6px;inset-inline-end:6px;width:30px!important;height:30px!important}
@N .pl-qr-name{gap:10px;margin-bottom:14px;font-size:17px}
@N .pl-qr{position:relative;width:296px;height:296px;padding:14px;border-radius:26px;border-color:color-mix(in srgb,var(--pl-border) 80%,transparent);box-shadow:0 1px 2px rgba(15,23,42,.05),0 12px 32px -16px rgba(15,23,42,.25)}
@N .pl-qr[data-ready] img,@N .pl-qr[data-ready] .pl-qr-logo{animation:pl-qr-in var(--pl-m-slow) var(--pl-m-out) both}
@keyframes pl-qr-in{from{opacity:0;transform:scale(.97)}}
@N .pl-qr-logo{position:absolute;top:50%;left:50%;display:flex;align-items:center;justify-content:center;width:62px;height:62px;margin:-31px 0 0 -31px;border-radius:18px;background:var(--pl-qr-bg)}
@N .pl-qr-logo .pl-wicon{border-radius:13px}
@N .pl-learn .pl-title{margin:4px 0 0}
@N .pl-points{display:flex;flex-direction:column;gap:20px;max-width:320px;margin:24px auto 0;padding:0;list-style:none;text-align:start}
@N .pl-points li{display:flex;align-items:flex-start;gap:14px}
@N .pl-point-icon{display:inline-flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;border-radius:13px;background:color-mix(in srgb,var(--pl-primary) 13%,var(--pl-bg));color:color-mix(in srgb,var(--pl-primary) 55%,var(--pl-text));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--pl-primary) 22%,transparent)}
@N .pl-point-text{display:flex;flex-direction:column;gap:2px;padding-top:2px;font:400 13.5px/19px var(--pl-font);color:var(--pl-text-secondary)}
@N .pl-point-text b{font:600 15px/20px var(--pl-font);color:var(--pl-text)}
@N .pl-learn-actions{display:flex;flex-direction:column;align-items:center;gap:6px;margin-top:28px}
@N .pl-learn-actions .pl-btn{min-height:44px;border-radius:14px;font-size:15px}
@N .pl-learn-more{font-size:14px;font-weight:600;color:var(--pl-text)}
@N .pl-get-list{display:flex;flex-direction:column;gap:4px;width:100%;max-width:360px;margin:18px auto 0;padding:0;list-style:none;text-align:start}
@N .pl-get-row{display:flex;align-items:center;gap:12px;padding:8px 4px}
@N .pl-get-row .pl-wicon{border-radius:12px}
@N .pl-get-name{display:block;font:600 15px/20px var(--pl-font)}
@N .pl-get-btn{flex:none;display:inline-flex;align-items:center;height:30px;padding:0 14px;border-radius:15px;background:color-mix(in srgb,var(--pl-text) 7%,var(--pl-bg));color:var(--pl-text);font:700 13px/1 var(--pl-font);text-decoration:none;transition:background-color var(--pl-m-fast),transform var(--pl-m-fast) var(--pl-m-out)}
@N .pl-get-btn:hover{background:color-mix(in srgb,var(--pl-text) 12%,var(--pl-bg))}
@N .pl-get-btn:active{transform:scale(.96)}
@N .pl-setup{display:flex;flex-direction:column;gap:2px;margin-top:4px}
.pl-row-setup{border-style:dashed!important;border-color:color-mix(in srgb,var(--pl-warning) 45%,transparent)!important;background:color-mix(in srgb,var(--pl-warning) 5%,var(--pl-bg))!important;text-decoration:none;cursor:pointer}
.pl-row-setup:hover{box-shadow:none!important}
.pl-setup-icon{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:12px;background:var(--pl-surface);color:var(--pl-text-secondary);opacity:.55;filter:grayscale(1)}
.pl-badge-setup{background:var(--pl-badge-beta-bg);color:var(--pl-badge-beta-fg);border-color:var(--pl-badge-beta-border)}
.pl-row-setup{position:relative;overflow:visible}
.pl-dev-tag{position:absolute;top:-8px;inset-inline-end:14px;flex-shrink:0;padding:1px 6px;background:var(--pl-bg);border:1px dashed var(--pl-border-strong);border-radius:6px;font:600 10px/14px var(--pl-font-mono);letter-spacing:.04em;text-transform:uppercase;color:var(--pl-text-secondary)}
.pl-setup-howto{align-self:center}
@C .pl-panel{width:392px;max-height:min(760px,calc(100vh - 48px));max-height:min(760px,calc(100dvh - 48px))}
@C .pl-hdr:not(.pl-hdr-end){padding:14px 14px 4px}
@W .pl-panel{flex-direction:row;width:800px;height:min(580px,calc(100vh - 48px));height:min(580px,calc(100dvh - 48px))}
@W .pl-panel>.pl-handle{display:none}
@W .pl-pane-l{display:flex;flex-direction:column;width:340px;flex:none;min-height:0;border-inline-end:1px solid color-mix(in srgb,var(--pl-border) 70%,transparent)}
@W .pl-pane-r{flex:1 1 auto;min-width:0;background:radial-gradient(120% 80% at 50% 0%,color-mix(in srgb,var(--pl-primary) 7%,transparent),transparent 60%),color-mix(in srgb,var(--pl-text) 2.5%,var(--pl-bg))}
@W .pl-pane-r>.pl-view{height:100%}
@W .pl-pane-r .pl-center{display:flex;flex-direction:column;align-items:center;padding-bottom:40px}
@W .pl-pane-r .pl-center>*{flex-shrink:0}
@W .pl-pane-r .pl-center>:first-child{margin-top:auto}
@W .pl-pane-r .pl-center>:last-child{margin-bottom:auto}
@W .pl-pane-l .pl-hdr{padding:20px 16px 14px 20px}
@W .pl-brand-row{display:flex;align-items:center;gap:10px;min-width:0}
@W .pl-brand-row .pl-brand-icon{border-radius:9px}
@W .pl-pane-l .pl-title{font-size:18px;line-height:24px}
@W .pl-pane-l .pl-search{padding:0 14px 10px}
@W .pl-pane-l .pl-search svg{inset-inline-start:28px}
@W .pl-pane-l .pl-search input{height:40px;border-radius:12px;font-size:14px}
@W .pl-pane-l .pl-body{padding:0 10px 12px}
@W .pl-pane-l .pl-list{gap:2px}
@W .pl-pane-l .pl-sec{padding:12px 10px 4px}
@W .pl-pane-l .pl-row{min-height:54px;padding:8px 10px;gap:12px;border-radius:14px;background:transparent;animation-duration:200ms}
@W .pl-pane-l .pl-row:hover{background:color-mix(in srgb,var(--pl-text) 5%,var(--pl-bg));border-color:transparent;box-shadow:none}
@W .pl-pane-l .pl-row[data-current]{background:color-mix(in srgb,var(--pl-primary) 13%,var(--pl-bg));border-color:color-mix(in srgb,var(--pl-primary) 40%,transparent)}
@W .pl-pane-l .pl-row-name>span:first-child{font-size:15px}
@W .pl-pane-l .pl-row:disabled{opacity:.45;cursor:default}
@W .pl-pane-l .pl-row[data-current]:disabled{opacity:1}
@W .pl-pane-l .pl-row-sub{font-size:12px}
@W .pl-pane-l .pl-row-arrow{display:none}
@W .pl-pane-l .pl-row-icon .pl-wicon{border-radius:10px}
@W .pl-pane-l .pl-status-chip{height:20px;padding:0 7px;font-size:10.5px}
@W .pl-pane-l .pl-status-chip[data-kind=detected]{height:auto;padding:0}
@W .pl-pane-l .pl-skel{height:54px;background:transparent}
@W .pl-pane-l .pl-skel i{width:36px;height:36px}
@W .pl-pane-l .pl-guide{display:none}
@W .pl-pane-l .pl-foot{align-items:flex-start;padding:12px 20px 14px}
@W .pl-pane-l .pl-disclaimer{text-align:start}
@W .pl-pane-l .pl-close,@W .pl-pane-r .pl-back{display:none}
@W .pl-pane-r .pl-hdr{justify-content:flex-end;padding:16px 16px 0}
@W .pl-pane-r .pl-hdr>span:first-child{display:none}
${SHEET}{@N .pl-panel{border-radius:calc(var(--pl-radius-xl)*1.2) calc(var(--pl-radius-xl)*1.2) 0 0;animation:pl-sheet-in 380ms var(--pl-m-out) both}@C .pl-panel{width:100%}@N .pl-brand{padding-bottom:14px}@N .pl-brand .pl-brand-icon{width:44px!important;height:44px!important;margin-bottom:4px}@N .pl-title{font-size:19px}@N .pl-hdr-end{padding:6px 12px 0}@N .pl-body{padding-inline:16px}@N .pl-search{padding-inline:16px}@N .pl-search svg{inset-inline-start:30px}@N .pl-qr{width:min(296px,calc(100% - 24px));height:auto}@W .pl-panel{flex-direction:column;width:100%;height:auto}@W .pl-panel>.pl-handle{display:block}@W .pl-pane-l{width:100%;border:0;min-height:0;flex:1 1 auto}@W .pl-panel[data-view=list]>.pl-pane-r,@W .pl-panel:not([data-view=list])>.pl-pane-l{display:none}@W .pl-pane-l .pl-close,@W .pl-pane-r .pl-back,@W .pl-pane-l .pl-guide,@W .pl-pane-r .pl-hdr>span:first-child{display:inline-flex}@W .pl-pane-r .pl-hdr{justify-content:space-between;padding:8px 16px 8px}@W .pl-pane-l .pl-hdr{padding:8px 16px 12px}@W .pl-pane-r .pl-center{padding-bottom:calc(24px + env(safe-area-inset-bottom))}@W .pl-pane-l .pl-row{min-height:60px}}
${reduced('% .pl-trace i{animation-duration:3s!important}% .pl-swap,% .pl-qr img,% .pl-qr-logo,% .pl-stage-icon{animation:none!important}%.pl-l-compact .pl-panel,%.pl-l-wide .pl-panel,%.pl-l-compact .pl-view,%.pl-l-wide .pl-view{animation:pl-fade-in 120ms both!important}% .pl-row,% .pl-row:hover,% .pl-row:active{transform:none!important}')}`
  .replace(/@N/g, ':is(.pl-l-compact,.pl-l-wide)').replace(/@C/g, '.pl-l-compact').replace(/@W/g, '.pl-l-wide');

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
${reduced('%.pl-overlay,% .pl-panel,% .pl-view,% .pl-pop,% .pl-pop-lg{animation:pl-fade-in 120ms both!important}%.pl-closing,%.pl-closing .pl-panel,% .pl-view-exit{animation:pl-fade-out 120ms forwards!important}% .pl-row,% .pl-shake,% .pl-skel::after{animation:none!important}% .pl-row,% .pl-row-icon,% .pl-row-arrow,% .pl-morph{transition:none!important}% .pl-row:hover .pl-row-icon,% .pl-row:active{transform:none}% .pl-halo{display:none}% .pl-ring-arc{animation-duration:2.2s!important}% .pl-check{animation:none!important;stroke-dashoffset:0}')}` + layoutCss();
