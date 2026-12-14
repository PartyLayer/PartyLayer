---
"@partylayer/sdk": patch
---

`asProvider()` refuses `executeTransaction`, `signTransaction` and `prepareTransaction` (4200) on a native CIP-0103 wallet instead of passing them straight through. They are not CIP-0103 methods, and sent directly they skipped the in-flight guard, `tx:status` and the unknown-outcome rules. Use `prepareExecute` or `prepareExecuteAndWait`.
