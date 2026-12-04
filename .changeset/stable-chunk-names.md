---
"@ngrok/ebi": patch
---

A client chunk keeps its name across builds when its code is the same, so a returning visitor's browser keeps it in the cache. Before, the build's id was in the client's routes module, and each build gave about 85 KB gzip of chunks new names, React DOM included. The document's payload now gives the router the directory of the static segment files.
