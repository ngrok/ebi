---
"@ngrok/ebi": minor
"create-ebi": minor
---

Development now runs on `@ngrok/app-server`, as production does. Run `app-server start` in place of `vite dev`, with `appServer({ framework: ebiAdapter() })` after `ebi()` in the Vite config. A page in development then gets the same headers, CSP nonce, logs, and plugins as in production. Before, plugin-rsc's own handler answered each page in development, so under `app-server start` the page's scripts had no nonce and the browser blocked them.

Plain `vite dev` now stops with `EBI_DEV_NEEDS_APP_SERVER`. The templates' `dev` script runs `app-server start`.

A module that fails to transform in development, such as one that imports TanStack Query with Query off, now answers 500 and opens Vite's error overlay. Before, under `app-server start`, Vite passed the request on, and the page router answered 404.

In development, a route table or server entry that fails to load, such as one that throws, now answers with ebi's error page and opens the overlay. A later plugin's error middleware still gets an error that does not come from a plugin hook.
