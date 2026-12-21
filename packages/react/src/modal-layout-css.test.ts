/**
 * Layout rules of the wallet picker that a DOM test cannot see (jsdom does no
 * layout), checked on the generated stylesheet itself.
 */
import { describe, expect, it } from 'vitest';
import { modalCss } from './modal-styles';

const css = modalCss();
const rules = (selector: string) => css.split('}').filter((rule) => rule.includes(`${selector}{`) || rule.includes(`${selector} {`));

describe('wallet picker stylesheet', () => {
  it('never centres the wide right pane with justify-content, which hides the top of an overflowing list', () => {
    // A centred flex column that overflows its scroll box spills above the top
    // edge, where it cannot be scrolled to: the first wallet of "Get a wallet"
    // and its heading were unreachable. Auto margins centre short content and
    // collapse to zero when it overflows.
    const pane = rules('.pl-pane-r .pl-center');
    expect(pane.length).toBeGreaterThan(0);
    for (const rule of pane) expect(rule).not.toMatch(/justify-content:\s*center/);
    expect(css).toMatch(/\.pl-pane-r \.pl-center>:first-child\{margin-top:auto\}/);
    expect(css).toMatch(/\.pl-pane-r \.pl-center>:last-child\{margin-bottom:auto\}/);
  });

  it('shows Detected as quiet secondary text, not a coloured status label', () => {
    const detected = rules('.pl-status-chip[data-kind=detected]').join('}');
    expect(detected).toContain('color:var(--pl-text-secondary)');
    expect(detected).not.toContain('--pl-success');
  });
});
