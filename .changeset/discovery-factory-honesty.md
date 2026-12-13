---
'@partylayer/sdk': minor
---

The generic discovery bridge now reports what it can actually do:

- An official adapter (or hosted-wallet profile) that implements the new optional `requestTransfer(intent, { partyId, network })` hook is offered as `client.requestTransfer` with the `transfer` capability; without the hook neither is offered. The hook receives only the allowlisted intent fields and the session's party and network. A result is committed only with a real Canton update id; a refusal (4001) is `rejected`, a definite ledger rejection (-32003) is `failed`, and any other failure after the wallet had the request is SUBMISSION_OUTCOME_UNKNOWN. A `failed` or `rejected` the wallet pushes while the transfer is running waits for its answer, so the transfer has one terminal `tx:status`.
- A factory-form wallet reports network support from its registry `networkHosts`, in any accepted network form, so it is offered on one of the entry's `additionalNetworks` only where it has a host.
- `restore` is reported for the factory form and for an official adapter with its own `restore`; `events` only when the registry entry declares `capabilities.events: true`.
- When the wallet's primary account reports `hasPreapproval` or `utilityPreapprovalAdmins`, the session carries them, on the discovery and announce bridges alike.
