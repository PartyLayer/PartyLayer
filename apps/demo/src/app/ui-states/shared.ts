/** The picker's storage key (see packages/react/src/last-wallet.ts). */
export const LAST_WALLET_KEY_FOR_DEMO = 'partylayer:last-wallet:v1';

/**
 * Demo-only CSS that holds the button in its hover and focus looks for review.
 * It sets the same variables the library's own :hover and :focus-visible
 * rules set; nothing here ships in the package.
 */
export const FORCE_CSS = `
.ui-force-hover .pl-cb{--pl-cb-bg:var(--pl-primary-hover);--pl-cb-shadow:var(--pl-shadow-button-hover);transform:translateY(-1px)}
.ui-force-hover .pl-cb-account{--pl-cb-bg:var(--pl-surface);--pl-cb-border:var(--pl-border-strong)}
.ui-force-focus .pl-cb{outline:2px solid var(--pl-focus-ring);outline-offset:2px}
.ui-force-press .pl-cb{transform:scale(.98)}
`;
