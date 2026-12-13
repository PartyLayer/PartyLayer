---
'@partylayer/react-native': patch
---

`PartyLayerProvider` no longer rebuilds its session store on every parent render when `sessionOptions` is written inline. Before, the status flickered, reconnect timers were lost and `on()` subscriptions stopped firing. Options are now compared by content, and callbacks such as `onInvalidate` reach the latest render. The store now subscribes to the client only once it mounts, so a render that never commits (static or server rendering on Expo web) leaves no listener behind. The docs now say that the client's `asyncStorage` is what restores a session after an app restart; the provider prop alone does not.
