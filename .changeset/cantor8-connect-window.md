---
'@partylayer/adapter-cantor8': patch
---

Cantor8 connect now ends when the user closes the wallet window, with `USER_REJECTED`, instead of waiting for the connect timeout, and the connect deadline's abort signal closes the window and releases the connection. A window the browser blocks is reported as `POPUP_BLOCKED` (for connect, message signing and submission) instead of `TRANSPORT_ERROR`, and a window closed before it loads is reported as `USER_REJECTED`.
