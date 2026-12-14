---
'@partylayer/react': patch
'@partylayer/react-native': patch
---

`useSubmitTransaction` (the React v1 hook and the React Native hook) no longer lets an app send again after an `unknown` outcome, which may still commit. It now exposes `hasUnresolved` and `acknowledgeUnknown()`: while `hasUnresolved` is true every later submit is refused without reaching the wallet (React returns `null` with an `UNRESOLVED_TRANSACTION` error, React Native rejects with that code), until the app has checked the ledger and acknowledges. The React Native hook also reports `outcome`, and its `reset()` no longer clears an unknown outcome.
