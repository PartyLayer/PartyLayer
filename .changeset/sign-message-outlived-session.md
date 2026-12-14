---
"@partylayer/sdk": patch
---

`client.signMessage` refuses a signature that arrives after the session it was requested for ended (an account switch the wallet reported, an expiry), with `SESSION_EXPIRED`, even when the caller did not pass `expectedSessionId`. A CIP-0103 signature names no account, so it could otherwise be reported as the new account's.
