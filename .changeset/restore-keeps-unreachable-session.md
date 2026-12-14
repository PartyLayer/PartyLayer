---
'@partylayer/sdk': patch
---

A saved session is no longer deleted on reload just because its wallet could not be reached yet. Examples: the page woke up offline, the gateway was slow, an extension announced late, or the app registered the wallet's adapter (such as a saved remote wallet URL) after an `await`. The session stays saved and is restored silently once the wallet can be reached: when its adapter is registered, the extension announces, the wallet list is read again, or the page comes back online or becomes visible. Only the wallet's own answer that the session is over (not connected, another party or network, an unauthorized refusal) still ends it with `session:expired`.
