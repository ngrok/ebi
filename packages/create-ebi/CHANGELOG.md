# create-ebi

## 0.1.0

### Minor Changes

- [#61](https://github.com/ngrok/ebi/pull/61) [`67f1f40`](https://github.com/ngrok/ebi/commit/67f1f4054af99405bd4bbf5b52e4baedcc213870) Thanks [@cody-dot-js](https://github.com/cody-dot-js)! - Development now runs on `@ngrok/app-server`, as production does. Run `app-server start` in place of `vite dev`, with `appServer({ framework: ebiAdapter() })` after `ebi()` in the Vite config. A page in development then gets the same headers, CSP nonce, logs, and plugins as in production. Before, plugin-rsc's own handler answered each page in development, so under `app-server start` the page's scripts had no nonce and the browser blocked them.
  
  Plain `vite dev` now stops with `EBI_DEV_NEEDS_APP_SERVER`. The templates' `dev` script runs `app-server start`.
  
  A module that fails to transform in development, such as one that imports TanStack Query with Query off, now answers 500 and opens Vite's error overlay. Before, under `app-server start`, Vite passed the request on, and the page router answered 404.
  
  In development, a route table or server entry that fails to load, such as one that throws, now answers with ebi's error page and opens the overlay. A later plugin's error middleware still gets an error that does not come from a plugin hook.

### Patch Changes

- [#40](https://github.com/ngrok/ebi/pull/40) [`f44bef2`](https://github.com/ngrok/ebi/commit/f44bef29390df6fb1179713d499584a30ead15a5) Thanks [@cody-dot-js](https://github.com/cody-dot-js)! - Add `create-ebi`, which starts a new ebi app on mantle. `pnpm create ebi my-app` copies the site template: prerendered pages and a form. `--template app` copies the app template: client routes with TanStack Query, and a server route with a form. Each app has an `AGENTS.md` and a `.mcp.json` that connects the ebi and mantle MCP servers.
