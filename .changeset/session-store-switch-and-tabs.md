---
'@partylayer/session': patch
'@partylayer/provider': patch
---

The session store follows wallet switches, logouts and late answers more accurately:

- A switch from one wallet to another made through the client is now one party change. It emits `party:changed` and calls `onInvalidate`, with no `disconnected` status in between and no reconnect scheduled. Before, it looked like a disconnect followed by a new connect.
- A logout made through the client's `disconnect()` (for example the React Native connect button) is now broadcast to the other tabs and never reconnects.
- A party or network message from another tab is ignored when this tab already shows that value or is not connected. Before, it could emit a duplicate `party:changed`, or give a disconnected tab a network.
- A restore that answers after the user started a connect or a disconnect no longer overwrites that state.
- A reconnect attempt in flight stops when the user connects or disconnects.
- A first visit with no saved session no longer shows `reconnecting`.
- The provider bridge passes the reason a session ended on as `reason` on `statusChanged`, and forwards `allowWallets` and `requiredCapabilities` from `connect` params to the client.
