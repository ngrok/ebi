---
"@ngrok/ebi": patch
---

A client page's error, such as invalid search params, now stops the routes' `headers` walk at the route whose `ErrorBoundary` renders it, as a server route's error does. The rsc build reads which names each client route module exports. When it cannot, such as for an alias path or `export *`, it prints a notice that names the import.
