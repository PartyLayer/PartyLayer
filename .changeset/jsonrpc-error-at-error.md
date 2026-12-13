---
"@partylayer/core": minor
"@partylayer/provider": patch
"@partylayer/sdk": patch
---

A wallet error whose JSON-RPC error object sits at `err.error` (`{ code, message, data }`, with no `code` of its own) now keeps its code. A -32003 is reported as a definite failure, 4100 and -32602 keep their meaning on `asProvider()` instead of becoming -32603, and an internal error after the request was sent is an unknown outcome. Core now exports the shared submit-error mapping (`mapSubmitError`, `unknownIfDispatched`, `isTransactionRejected`) and the reader `jsonRpcError`, so every CIP-0103 submit path applies the same rules.
