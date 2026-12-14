---
'@partylayer/sdk': patch
---

Switching wallets with a hook no longer emits a client `error` event. The hook cancels its pending connect through the abort signal and starts the next one; that cancellation was reported as a `USER_REJECTED` `error` event, so apps that toast error events showed a cancellation the user never made. The cancelled call still rejects with `USER_REJECTED`. A cancellation with no newer connect still emits the event.
