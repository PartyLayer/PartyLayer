---
'@partylayer/session': patch
---

A logout made through the client (`client.disconnect()`, for example from the React Native connect button or a vanilla app) now reaches the other tabs every time. Before, only the first one per page was broadcast: after the user reconnected through the modal and logged out again, other tabs stayed connected, and a transient connection drop was never reconnected for the rest of the page's life. Any new connected session now re-arms both.
