# @partylayer/adapter-nightly

> **Default application integration:** `PartyLayerKit` and `ConnectButton` use
> official CIP-0103 announce discovery for Nightly on Canton Mainnet. Install
> `@partylayer/react @tanstack/react-query` and follow the
> [quick start](https://partylayer.xyz/docs/quick-start).
> Native provider paths and limits are recorded in the [integration matrix](https://github.com/PartyLayer/PartyLayer/blob/main/docs/wallet-cip0103-matrix.md).

> **Deprecated.** `@partylayer/sdk`'s default client connects Nightly (extension 1.51.54
> and later) through official CIP-0103 announce discovery on Canton Mainnet, without this
> package. Extension 1.51.54 no longer has `createTransferCommand` or
> `submitTransactionCommand`, so this adapter's submit and transfer do not work against
> it. Remove `NightlyAdapter` from `adapters`/`additionalAdapters`.

> **Legacy integration.** This package predates the generic bridge and is kept for
> compatibility; a new wallet should not copy this pattern. New wallets integrate
> through Path A or Path B with no PartyLayer-specific code, see
> <https://partylayer.xyz/docs/generic-bridge>.

<div align="center">

**Nightly Wallet adapter for PartyLayer**

[![npm version](https://img.shields.io/npm/v/@partylayer/adapter-nightly.svg?style=flat-square)](https://www.npmjs.com/package/@partylayer/adapter-nightly)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

</div>

---

## Overview

Adapter for the [Nightly Wallet](https://nightly.app/), a multichain wallet with Canton Network support. The wallet injects at `window.nightly.canton` and uses a callback-based signing interface.

> **Note**: `@partylayer/sdk` no longer registers or returns this adapter by default.

---

## Installation

```bash
npm install @partylayer/adapter-nightly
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
  const wallet = (await client.listWallets()).find(wallet => wallet.walletId === 'nightly');
  if (!wallet) throw new Error('nightly is unavailable on this network');
  return client.connect({ walletId: wallet.walletId });
}
```

---

## Links

- [GitHub Repository](https://github.com/PartyLayer/PartyLayer)
- [Nightly Wallet](https://nightly.app/)
- [Report Issues](https://github.com/PartyLayer/PartyLayer/issues)

---

## License

MIT
