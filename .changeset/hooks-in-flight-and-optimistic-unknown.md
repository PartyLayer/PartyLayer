---
"@partylayer/react": patch
"@partylayer/react-native": patch
---

- The v1 React `useSubmitTransaction` refuses a second call while one is running (it returns `null` without reaching the wallet) and exposes `outcome` (`unknown`, `failed` or `rejected`) so an app can tell a payment that may still commit from one that did not. React Native's sign, submit and ledger hooks refuse a second call while one is running too.
- `optimisticMutationOptions` keeps the optimistic value when the write's outcome is unknown instead of rolling back as if it failed; the `onSettled` refetch shows the truth.
