# @partylayer/adapter-console

> **Default application integration:** `PartyLayerKit` and `ConnectButton` use
> official CIP-0103 discovery for Console on Devnet, Testnet and Mainnet. Install
> `@partylayer/react @tanstack/react-query` and follow the
> [quick start](https://partylayer.xyz/docs/quick-start).

> **Legacy integration.** This package predates the generic bridge and is kept for
> compatibility; a new wallet should not copy this pattern. New wallets integrate
> through Path A or Path B with no PartyLayer-specific code, see
> <https://partylayer.xyz/docs/generic-bridge>.

<div align="center">

**Console Wallet adapter for PartyLayer**

[![npm version](https://img.shields.io/npm/v/@partylayer/adapter-console.svg?style=flat-square)](https://www.npmjs.com/package/@partylayer/adapter-console)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

</div>

---

## Overview

This compatibility package supports apps that explicitly register `ConsoleAdapter`.
It uses the callback-first Console dApp SDK 2.2.8 for the extension and mobile
connection modes. See the [Console integration guide](https://github.com/PartyLayer/PartyLayer/blob/main/docs/wallets/console.md).

---

## Installation

```bash
npm install @partylayer/sdk @partylayer/adapter-console
```

---

## Usage with SDK

```typescript
import { createPartyLayer } from '@partylayer/sdk';
import { ConsoleAdapter } from '@partylayer/adapter-console';

const client = createPartyLayer({
  network: 'devnet',
  app: { name: 'My Canton dApp' },
  additionalAdapters: [new ConsoleAdapter()],
});
// Call from your Connect button's click handler.
export async function connectWallet() {
  const wallet = (await client.listWallets()).find(wallet => wallet.walletId === 'console');
  if (!wallet) throw new Error('console is unavailable on this network');
  return client.connect({ walletId: wallet.walletId });
}
```

---

## Links

- [GitHub Repository](https://github.com/PartyLayer/PartyLayer)
- [Console Wallet Docs](https://docs.digitalasset.com/integrate/devnet/index.html)
- [Report Issues](https://github.com/PartyLayer/PartyLayer/issues)

---

## License

MIT
