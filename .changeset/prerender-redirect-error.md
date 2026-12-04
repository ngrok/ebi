---
"@ngrok/ebi": patch
---

A loader of a prerendered route that redirects at build time now stops the build with `EBI_PRERENDER_ROUTE_ERROR`, the route id, and the redirect target. Before, Vite printed `[object Response]` with no route.
