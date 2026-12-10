# @partylayer/adapter-loop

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

**5N Loop Wallet adapter for PartyLayer**

[![npm version](https://img.shields.io/npm/v/@partylayer/adapter-loop.svg?style=flat-square)](https://www.npmjs.com/package/@partylayer/adapter-loop)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

</div>

---

## Overview

Adapter for the [5N Loop Wallet](https://github.com/fivenorth-io/loop-sdk). Uses the official `@fivenorth/loop-sdk` package which communicates via QR code / popup flow over WebSocket.

> **Note**: This adapter is included in `@partylayer/sdk` by default. You only need to install it separately if building a custom setup.

---

## Installation

```bash
npm install @partylayer/adapter-loop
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
  const wallet = (await client.listWallets()).find(wallet => wallet.walletId === 'loop');
  if (!wallet) throw new Error('loop is unavailable on this network');
  return client.connect({ walletId: wallet.walletId });
}
```

---

## Connection and ledger behavior

The adapter uses Loop's native CIP-0103 provider for connection verification,
restoration and Ledger API requests. A session is accepted only when the wallet
and ledger network are connected and its live party and network match the
requested session. `canton:devnet` and `canton:da-devnet` identify the same Loop
network; equivalent Testnet, Mainnet and local names are normalized as well.

Loop SDK 0.18 caches its provider against its first initialization. PartyLayer
initializes that singleton once and reuses it across disconnects and recreated
adapter instances. Explicit disconnect revokes the vendor session; `dispose()`
releases an established adapter owner and subscriptions while retaining its ticket
for a new client's silent restoration. Disposing or aborting an unfinished connect
cancels its approval flow instead. Changing
Loop networks on the same page requires a reload; reinitializing the singleton
would leave the provider bound to the old connection. Avoid independently calling
`loop.init()` while PartyLayer owns this integration.

Ledger requests preserve the body, separate query and path fields, and the
vendor's endpoint restrictions. Modern active-contract `eventFormat` bodies are
forwarded without translating them to legacy filters. Pass completions options
in `query`, rather than appending them to `resource`. Responses retain
PartyLayer's `{ response: JSON.stringify(body) }` compatibility shape. A vendor
error is surfaced without retrying through another endpoint or request format.

Existing message signing, combined transaction submission, transfer and
transaction-event APIs retain their documented behavior. An asynchronous
submission acknowledgement is not a committed ledger update, and a command or
submission ID is never substituted for an update ID. The adapter does not retry
writes or automatically reopen a rejected connection.


## Links

- [GitHub Repository](https://github.com/PartyLayer/PartyLayer)
- [Loop SDK](https://github.com/fivenorth-io/loop-sdk)
- [Report Issues](https://github.com/PartyLayer/PartyLayer/issues)

---

## License

MIT
