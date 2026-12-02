# @partylayer/adapter-cantor8

> **Default application integration:** The React kit already includes this compatibility
> runtime where applicable. Install `@partylayer/react @tanstack/react-query` in one
> command and use `PartyLayerKit` with `ConnectButton`; no per-wallet package
> installation is required. See [the quick start](https://partylayer.xyz/docs/quick-start).
> The instructions below are for explicitly using this standalone compatibility package.
> Native provider paths and limits are recorded in the [integration matrix](https://github.com/PartyLayer/PartyLayer/blob/main/docs/wallet-cip0103-matrix.md).

> **Legacy integration.** This package predates the generic bridge and is kept for
> compatibility; a new wallet should not copy this pattern. New wallets integrate
> through Path A or Path B with no PartyLayer-specific code, see
> <https://partylayer.xyz/docs/generic-bridge>.

<div align="center">

**Cantor8 Wallet adapter for PartyLayer**

[![npm version](https://img.shields.io/npm/v/@partylayer/adapter-cantor8.svg?style=flat-square)](https://www.npmjs.com/package/@partylayer/adapter-cantor8)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

</div>

---

## Overview

The [Cantor8 (C8) Wallet](https://cantor8.tech/about) integration uses the official
SDK's hosted popup on Devnet and Mainnet. It supports message signing for the
connected party and combined transaction signing and submission. Transaction
submission returns a command acknowledgement. Verify the resulting ledger
update through your application's read source.

> **Note**: This adapter is included in `@partylayer/sdk` by default. You only need to install it separately if building a custom setup.

---

## Installation

```bash
npm install @partylayer/adapter-cantor8
```

---

## Usage with SDK

```typescript
import { createPartyLayer } from '@partylayer/sdk';

const client = createPartyLayer({
  network: 'devnet',
  app: { name: 'My Canton dApp' },
});
// Call from your Connect button's click handler.
export async function connectWallet() {
  const wallet = (await client.listWallets()).find(wallet => wallet.walletId === 'cantor8');
  if (!wallet) throw new Error('cantor8 is unavailable on this network');
  return client.connect({ walletId: wallet.walletId });
}
```

---

## Links

- [GitHub Repository](https://github.com/PartyLayer/PartyLayer)
- [Cantor8](https://cantor8.tech/about)
- [Report Issues](https://github.com/PartyLayer/PartyLayer/issues)

---

## License

MIT
