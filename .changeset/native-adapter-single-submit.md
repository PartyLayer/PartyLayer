---
'@partylayer/react': patch
---

`NativeCIP0103Adapter` (from `createNativeAdapter`) now submits a transaction exactly once. It no longer advertises `signTransaction`, because CIP-0103 has no sign-only call and the old sign step already handed the command to the wallet. `submitTransaction` sends the standard CIP-0103 `prepareExecuteAndWait` / `prepareExecute` params, accepts the `null` acknowledgement that `prepareExecute` returns without crashing or inventing a transaction id, and reports a lost answer after dispatch as `SUBMISSION_OUTCOME_UNKNOWN`.
