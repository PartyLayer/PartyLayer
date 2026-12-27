---
"@partylayer/react": major
"@partylayer/sdk": minor
"@partylayer/core": minor
"@partylayer/adapter-walletconnect": minor
"create-partylayer-app": minor
"@partylayer/react-native": patch
---

WalletConnect support is now a separate install, so apps that do not offer it no longer download WalletConnect's packages or meet their license.

If you use WalletConnect, install `@partylayer/adapter-walletconnect` and change `walletConnect={{ projectId }}` to `walletConnect={walletConnect({ projectId })}`, with `walletConnect` imported from that package. Apps that do not use WalletConnect change nothing. See https://partylayer.xyz/docs/migration#react-4-0.
