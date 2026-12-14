---
"@ngrok/ebi": patch
---

A document that renders in full now starts the queries of each `prefetch` together with the loaders. Before, the queries started after each loader ended, so the document took the loaders' time plus the queries' time. A page with a 100 ms loader and a 100 ms query now ends in about 105 ms, where it took 208 ms. Such a document is each one for a bot and each one of a page with no PPR shell. A PPR page with a `dynamic` route already worked this way.

One behavior changes with it. When a loader redirects or fails, the queries of that route and of each route under it have started. Their signal then aborts, and the document does not hold their data, as before. So a `queryFn` now runs also for a visitor that a loader then refuses: it must check its own access, and it must have no side effect.
