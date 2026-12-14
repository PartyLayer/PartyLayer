---
'@partylayer/registry-client': patch
---

A registry revalidation answered with `304 Not Modified` (and a failed or missing registry or signature response) now reads the response body before dropping it. Browsers logged every such unread response as a failed request (`net::ERR_ABORTED` on `registry.json` in devtools on each page load), which looked like a registry outage although the wallet list loaded.
