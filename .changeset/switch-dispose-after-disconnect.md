---
'@partylayer/sdk': patch
---

A replaced registry adapter is disposed only after the wallet switch has sent its disconnect. Before, a registry update handled while the switch was announced could dispose the previous wallet's adapter before its disconnect ran.
