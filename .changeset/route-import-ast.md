---
"@ngrok/ebi": minor
---

Fix the routes file rewrite for an import path that holds `)`, such as `routes/_void(0)/x.tsx`. The Vite plugin now reads the routes file as a syntax tree, and only the options of `route()`, `layout()`, and `resource()`, so another object with a `server` or `client` key stays as it is.

Breaking: each `server` and `client` must be `() => import("./file")` in the options object in the routes file. Another form, such as a block body, a variable, a wrapper function, a computed key, or `true`, fails the build with `EBI_ROUTE_IMPORT_FORM`. A module that reaches the wrong build through an options variable, a spread, or another plugin now fails with the same code when the server loads the route table. Before, such a module went into the other side's bundle with no error.
