---
'@partylayer/sdk': patch
---

`client.asProvider()` submissions to browser-native wallets (`prepareExecute`, `prepareExecuteAndWait` for Vala, Walley, Cauri, Supanova, OneSwap, remote wallets and announced extensions) now emit `tx:status` like `client.submitTransaction`, so an app waiting on `tx:status` gets an answer on either surface. A timeout, transport or internal error after the request may have reached the wallet is now `SUBMISSION_OUTCOME_UNKNOWN` on this path too, matching the bridge path; definite wallet answers keep their own code.
