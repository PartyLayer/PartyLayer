---
"@partylayer/sdk": patch
"@partylayer/provider": patch
"@partylayer/session": patch
"@partylayer/react": patch
---

Tabs of one origin now show the same session. When another tab connects a different session, switches wallet or logs out, the client follows it through its default browser storage: its own session ends locally (`session:disconnected` with `reason: 'other_tab'`, and no wallet disconnect, since the wallet connection may be the one the other tab now uses), then the other tab's session is restored without a wallet prompt, even after a logout in this tab. A tab never writes or clears the stored session while following, so a tab that is behind cannot delete a newer tab's session, and a session it cannot restore stays stored for the tab that owns it. The provider bridge forwards `other_tab`, and the session store ends the session without reconnecting, clearing or broadcasting. `PartyLayerKit`'s other tab no longer shows a stale account after a disconnect or a switch.
