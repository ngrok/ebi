---
"@ngrok/ebi": minor
---

Fix the routes file rewrite for an import path that holds `)`, such as `routes/_void(0)/x.tsx`. The Vite plugin now reads the routes file as a syntax tree.

Breaking: a route's `server` or `client` must be `() => import("./file")` or `true`. Any other form, such as a block body, a variable, or a wrapper function, now fails the build with `EBI_ROUTE_IMPORT_FORM`. Before, such a module went into the other side's bundle with no error.
