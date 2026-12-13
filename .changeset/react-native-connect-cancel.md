---
'@partylayer/react-native': patch
---

Connects in React Native can now be cancelled, and a stale result no longer overwrites current state.

- `ConnectModal` passes an abort signal to every connect and aborts it when the sheet is closed, Cancel is pressed, the modal unmounts or the client changes. A later approval in the wallet app no longer connects a session the user dismissed or calls `onClose` again.
- `useConnect` gives each attempt its own id and signal. A new attempt, a client swap or unmount aborts the previous one, and its late success or failure is ignored: the old client's session no longer appears on a new client, and a superseded attempt no longer switches the hook to `error` while another wallet is connected. A caller's own `signal` is still honoured.
