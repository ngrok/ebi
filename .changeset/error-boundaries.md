---
"@ngrok/ebi": patch
---

Add route error boundaries and not-found pages. A route module can export an `ErrorBoundary`, a `"use client"` component that renders in place of the route when its loader or component throws. `useRouteError()` and `isRouteErrorResponse()` come from `@ngrok/ebi/client`, and the `react-router` compat module now returns the real error instead of `null`. `notFound()` from `@ngrok/ebi/server` sends a 404. A URL with no route now sends a 404 HTML page with the outer layout's `ErrorBoundary`, not a plain-text `Not Found`. A loader error now sends a 500 page with the nearest boundary instead of failing the request. A server route whose `ErrorBoundary` is not a client component throws `EBI_ERROR_BOUNDARY_NOT_CLIENT`. Search params that a route's `search` schema rejects now send a 400 page instead of a 500.
