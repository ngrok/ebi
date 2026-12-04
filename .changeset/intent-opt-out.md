---
"@ngrok/ebi": patch
---

Add `intent: false` to `route()`. Hover, focus, and touch on a link to that page do not prefetch its payload or run its `prefetch`, so its loader runs only on the click. A client route still loads its module on hover. `usePrefetch()` still prefetches it. `layout()` and `resource()` do not take it.
