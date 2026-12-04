---
"@ngrok/ebi": minor
---

Fix the routes file rewrite for an import path that holds `)`, such as `routes/_void(0)/x.tsx`. The Vite plugin now reads the routes file as a syntax tree. It drops each `server: () => import(...)` or `client: () => import(...)` of the other side, as before, and leaves a `server` or `client` with another value, such as a label, as it is.

Breaking: in the options object of `route()`, `layout()`, or `resource()`, each `server` and `client` must be `() => import("./file")`. Another form, such as a block body, a variable, a wrapper function, a computed key that is not a string literal, or `true`, fails the build with `EBI_ROUTE_IMPORT_FORM`. A module that reaches the wrong build in another way, such as an options variable from another module, now fails with the same code when the server loads the route table, if its route is in that table. Before, such a module went into the other side's bundle with no error. Name the routes file in `ebi({ routes })` with its own extension, such as `./app/routes.ts`: the rewrite applies only to that file.
