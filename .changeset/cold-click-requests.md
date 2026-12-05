---
"@ngrok/ebi": patch
---

A click with no hover now starts its page's module request in the click's own task, and its data request too once the route's `prefetch` chunk has loaded. Since each route's `prefetch` moved into its own chunk, the router ran a `prefetch` after an `import()` of its loaded chunk. In the bench, that `import()` settled after the browser drew the frame of the click, so the data request started about 10 ms late. The module of a client route started to load in the render of the navigation, after the same frame. A cold navigation in the bench goes from 51 ms back to 39 ms on desktop, and from 207 ms to 198 ms on the throttled mobile profile.
