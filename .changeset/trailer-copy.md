---
"@ngrok/ebi": patch
---

A host that transfers a chunk of a document's body, such as to a worker, no longer breaks each later document. Each document now gets its own copy of the closing tags. Before, each document sent the same array, and a transfer detached its memory. Node's HTTP server and `@ngrok/app-server` on Node and on Vercel do not transfer a chunk, so they did not fail.
