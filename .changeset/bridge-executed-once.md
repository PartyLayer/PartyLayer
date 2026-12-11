---
'@partylayer/provider': patch
---

The CIP-0103 bridge emits one `executed` or `failed` per command id. Console and Cantor8 report `executed` themselves and the receipt reported it again, so dApps saw `pending, executed, executed`.
