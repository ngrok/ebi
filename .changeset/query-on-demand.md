---
"@ngrok/ebi": minor
---

Load TanStack Query in the browser only when the app uses it. The `ebi()` Vite plugin has a new `query` option. By default, Query is on only when the routes file, or an app file that it imports, names a route `prefetch`. With Query off, the router loads no query-core, so the site fixture's first-load JavaScript drops from 86.6 to 79.7 KB gzip (−8%).

App code that imports `@tanstack/react-query` while Query is off now stops the build and the dev server with `EBI_QUERY_OFF`. If an app uses Query with no route `prefetch`, turn Query on. Before: `ebi({ routes: "./app/routes.ts" })`. After: `ebi({ routes: "./app/routes.ts", query: true })`.
