/**
 * The site card (/opengraph-image), used by the homepage and by any route
 * without a card of its own. Same layout as every other card (src/lib/og/card.tsx),
 * with the real PartyLayer logo.
 */
import { ogCard } from '../lib/og/card';

export const alt = 'PartyLayer: one SDK for every supported Canton wallet';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image() {
  return ogCard({
    title: 'One SDK for every supported Canton wallet',
    description: 'CIP-0103 Canton wallet integration: install the React kit once for supported wallet runtimes, a branded Connect Wallet button, themes and typed APIs.',
    path: '/',
  });
}
