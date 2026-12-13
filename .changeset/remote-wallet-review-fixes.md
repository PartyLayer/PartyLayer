---
'@partylayer/sdk': patch
---

`createRemoteWalletAdapter`: tighten outcomes and session handling.

- A refusal before the wallet created the command now reports `details.submitted: false` with `stage: 'prepare'`: `SESSION_EXPIRED` (and the session ends) when the wallet no longer accepts the session, otherwise `WALLET_REFUSED`. A refusal that says the command id is already in use stays `SUBMISSION_OUTCOME_UNKNOWN`.
- Each client that receives the same adapter instance gets its own connection, so one client's login no longer replaces another's session.
- When the wallet closes its own login window and the session token is already known, `status` is checked for up to 3 seconds before the connect ends.
- After the wallet reports a transaction signed, a closed approval window waits up to two more minutes for the outcome instead of 3 seconds.
- Events are read with `fetch`, sending the token as a bearer header as well as the protocol's query parameter, with no referrer and no cookies. A dropped stream is reopened up to three times; an unauthorized stream ends the session; a stream that cannot be reopened ends in-flight waits as `SUBMISSION_OUTCOME_UNKNOWN`.
- A new login revokes the adapter's earlier session, a token whose connect fails the identity check is revoked and not kept, and the adapter supports `release()` when the wallet is retired.
