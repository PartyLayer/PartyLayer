---
'@partylayer/sdk': patch
'@partylayer/registry-client': minor
---

Background wallet preparation prepares every wallet in parallel, so one slow probe no longer delays the others, and it reads the cached registry: it revalidates over the network at most once per cache TTL instead of after every connect, disconnect or switch. New `RegistryReadOptions.revalidate` (`getRegistry(options)`, `getWalletEntry(id, options)`) gives other background callers the same throttle; the default is unchanged.
