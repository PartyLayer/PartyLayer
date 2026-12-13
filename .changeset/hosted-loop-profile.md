---
'@partylayer/sdk': patch
---

Internal preparation for moving Loop onto the generic CIP-0103 discovery path: the SDK now ships a Loop profile over Loop's own CIP-0103 provider, loaded on demand from a private entry, with `@fivenorth/loop-sdk` pinned to the version the bundled Loop adapter uses. No behaviour change: the default client still connects Loop through the bundled `LoopAdapter`, and the published registry still routes Loop to it, so the new profile is not used yet.
