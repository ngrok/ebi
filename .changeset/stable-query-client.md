---
"@ngrok/ebi": patch
---

Fix a query loop. A client route that called `useSuspenseQuery` with no `Suspense` boundary above it ran its query again and again, about 1,000 times a second, on the first load and after a navigation. The browser now keeps one Query client for the document, so a suspended render that starts again finds the query that is already running. The server still makes a client for each request.
