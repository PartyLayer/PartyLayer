---
'@partylayer/sdk': patch
---

A remote wallet's approval window (`createRemoteWalletAdapter`) now closes whenever the wait for a transaction's outcome ends, including when it ends as `SUBMISSION_OUTCOME_UNKNOWN` after a timeout or a lost event stream. Before, the window could stay open, and approving it after the app had shown "unknown" would execute the command behind the app's back.
