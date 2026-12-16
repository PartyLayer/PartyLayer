/**
 * Social cards of the stand-alone pages (/og/pages/<key>). Each page's
 * metadata takes its description from here, so the page and its card share
 * one text.
 */
import type { CantonCoinNetwork } from '../canton-coin-transfer';
import type { CardContent } from './card';

// The labels of cantonCoinNetworks, kept here so the card routes do not load
// the transfer module (and the client packages it imports) at build time. The
// Record type fails the build if a network is added there and not here.
const networkLabels: Record<CantonCoinNetwork, string> = { devnet: 'Devnet', testnet: 'Testnet', mainnet: 'Mainnet' };

const transferCards = Object.fromEntries(
  (Object.keys(networkLabels) as CantonCoinNetwork[]).map((network) => {
    const label = networkLabels[network];
    return [`kit-demo-transfer-${network}`, {
      title: `${label} Canton Coin transfer test`,
      description: `Connect a ${label} wallet, approve a Canton Coin transfer of at most 1 CC, and verify the result on the ledger.`,
      path: `/kit-demo/transfer/${network}`,
    }];
  }),
) as Record<`kit-demo-transfer-${CantonCoinNetwork}`, CardContent>;

export const PAGE_CARDS = {
  'kit-demo': {
    title: 'PartyLayerKit theming playground',
    description: 'Interactive playground for PartyLayerKit: switch theme families, accents, light/dark/auto modes and ConnectButton account states, and watch the connect UI update live.',
    path: '/kit-demo',
  },
  'cost-demo': {
    title: 'Transaction cost visibility',
    description: 'Read live pre-submission cost estimates and a captured paid_traffic_cost from a Canton validator, through PartyLayer cost hooks and CostPreview (CIP-0104 reference).',
    path: '/cost-demo',
  },
  'transfer-preview': {
    title: 'Transfer Review Demo',
    description: 'Try the PartyLayer transfer review screen with sample data before a simulated wallet handoff.',
    path: '/transfer-preview',
  },
  ...transferCards,
} satisfies Record<string, CardContent>;

export type PageCardKey = keyof typeof PAGE_CARDS;
