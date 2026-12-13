---
'@partylayer/adapter-loop': patch
---

Loop `signMessage` now accepts a signature that Loop returns as `{ signature }` as well as a plain string, as Loop's own CIP-0103 handler does. Before, the object was passed through as the signature, and the client then rejected it as an invalid message signature. An answer that has no signature is now refused with a clear error.
