---
'@partylayer/adapter-nightly': patch
---

Check the installed Nightly provider for Ledger API transport on connection and
session restoration. Preserve path and query arguments on ledger requests.
Require the active Nightly party to match the saved session before restoring
or requesting a signature, transfer or ledger read.
