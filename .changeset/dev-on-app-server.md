---
"@ngrok/ebi": minor
"create-ebi": minor
---

Development now runs on `@ngrok/app-server`, as production does. Run `app-server start` in place of `vite dev`, with `appServer({ framework: ebiAdapter() })` after `ebi()` in the Vite config. A page in development then gets the same headers, CSP nonce, logs, and plugins as in production. Before, plugin-rsc's own handler answered each page in development, so under `app-server start` the page's scripts had no nonce and the browser blocked them.

Plain `vite dev` now stops with `EBI_DEV_NEEDS_APP_SERVER`. The templates' `dev` script runs `app-server start`.
