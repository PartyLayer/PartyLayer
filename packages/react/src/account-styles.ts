/**
 * Stylesheet of the account panel in the compact and wide layouts. Loaded on
 * demand (its own chunk, prefetched when the account button is hovered or
 * focused, and when idle after connecting), so it is not in the initial bundle.
 */
export const ACCOUNT_STYLE_ID = 'partylayer-ui-account';

export const ACCOUNT_CSS = `.pl-acct{width:348px;padding-bottom:6px;border-radius:calc(var(--pl-radius-lg)*1.45);border-color:color-mix(in srgb,var(--pl-border) 60%,transparent);overflow-x:hidden}
.pl-acct-hero{position:relative;padding:38px 18px 14px}
.pl-acct-hero::before{content:'';position:absolute;inset:0 0 auto;height:74px;background:radial-gradient(circle at 86% 34%,rgba(255,255,255,.55) 0 2.5px,transparent 3.5px),radial-gradient(circle at 86% 34%,transparent 0 21px,rgba(255,255,255,.32) 22px 23.5px,transparent 24.5px),radial-gradient(circle at 86% 34%,transparent 0 38px,rgba(255,255,255,.16) 39px 40px,transparent 41px),linear-gradient(120deg,var(--pl-id-a),var(--pl-id-b))}
[dir=rtl] .pl-acct-hero::before{transform:scaleX(-1)}
.pl-acct-av{position:relative;z-index:1;display:inline-flex;border-radius:50%;box-shadow:0 0 0 4px var(--pl-bg),0 8px 20px -6px rgba(15,23,42,.35)}
.pl-acct-badge{position:absolute;inset-inline-end:-4px;bottom:-2px;display:inline-flex}
.pl-acct-id{position:relative;margin-top:10px;min-width:0}
.pl-acct-hint{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:700 18px/24px var(--pl-font);letter-spacing:-.01em}
.pl-acct-fp{display:flex;align-items:center;gap:4px;margin-top:1px;font-size:13px;line-height:18px;color:var(--pl-text-secondary)}
.pl-acct-meta{display:flex;align-items:center;gap:8px;margin-top:10px;min-width:0;font-size:13px;color:var(--pl-text-secondary)}
.pl-acct-wallet{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pl-acct-meta .pl-chip{height:22px;border-radius:11px;padding:0 9px}
.pl-l-wide .pl-acct-hero{text-align:center;padding-top:30px}
.pl-l-wide .pl-acct-hero::before{height:66px}
.pl-l-wide .pl-acct-av{margin:0 auto}
.pl-l-wide .pl-acct-fp,.pl-l-wide .pl-acct-meta{justify-content:center}
.pl-acct .pl-callout{margin:0 14px 10px;padding:12px 14px;border-radius:14px}
.pl-acct .pl-callout-warning{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--pl-warning) 30%,transparent)}
.pl-acct ol>li{margin:0 -8px;padding:8px!important;border-radius:12px}
.pl-acct ol>li[data-status=unknown]{background:var(--pl-warning-bg)}
.pl-acct ol>li[data-status=failed]{background:color-mix(in srgb,var(--pl-error-bg) 60%,transparent)}
.pl-acct .pl-mlist{padding:6px 8px;border-top-color:color-mix(in srgb,var(--pl-border) 70%,transparent)}
.pl-acct .pl-mi{min-height:46px;gap:12px;border-radius:12px;font-weight:550}
.pl-acct .pl-mi>svg{box-sizing:content-box;padding:7px;border-radius:10px;background:color-mix(in srgb,var(--pl-text) 6%,transparent);opacity:1}
.pl-acct .pl-mi[data-tone=danger]>svg{background:var(--pl-error-bg)}
.pl-acct .pl-mdiv{display:none}
@media (max-width:560px),(pointer:coarse) and (max-width:768px){.pl-acct{width:100%;border-radius:calc(var(--pl-radius-xl)*1.2) calc(var(--pl-radius-xl)*1.2) 0 0}.pl-acct .pl-handle{position:relative;z-index:2;margin:8px auto -12px;background:rgba(255,255,255,.7)}}`;
