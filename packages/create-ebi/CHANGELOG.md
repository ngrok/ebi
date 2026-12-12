# create-ebi

## 0.1.0

### Minor Changes

- [#61](https://github.com/ngrok/ebi/pull/61) [`67f1f40`](https://github.com/ngrok/ebi/commit/67f1f4054af99405bd4bbf5b52e4baedcc213870) Thanks [@cody-dot-js](https://github.com/cody-dot-js)! - Development now runs on `@ngrok/app-server`, as production does. Run `app-server start` in place of `vite dev`, with `appServer({ framework: ebiAdapter() })` after `ebi()` in the Vite config. A page in development then gets the same headers, CSP nonce, logs, and plugins as in production. Before, plugin-rsc's own handler answered each page in development, so under `app-server start` the page's scripts had no nonce and the browser blocked them.
  
  Plain `vite dev` now stops with `EBI_DEV_NEEDS_APP_SERVER`. The templates' `dev` script runs `app-server start`.
  
  A module that fails to transform in development, such as one that imports TanStack Query with Query off, now answers 500 and opens Vite's error overlay. Before, under `app-server start`, Vite passed the request on, and the page router answered 404.
  
  In development, a route table or server entry that fails to load, such as one that throws, now answers with ebi's error page and opens the overlay. A later plugin's error middleware still gets an error that does not come from a plugin hook.

- [#219](https://github.com/ngrok/ebi/pull/219) [`2eb2a94`](https://github.com/ngrok/ebi/commit/2eb2a94e513554a82765b327b4c3301881ebfb8d) Thanks [@cody-dot-js](https://github.com/cody-dot-js)! - Require Node.js 26.15.0 or later. `engines.node` is now `^26.15.0` in `@ngrok/ebi`, `create-ebi`, and the `create-ebi` templates. Node.js 26.15.0 is the December 7 security release, and it fixes CVEs that older 26.x releases have.
  
  Breaking: Node.js 26.0.0 to 26.14.x is no longer supported. Update Node.js to 26.15.0 or later. Set `engines.node` in your app's `package.json` to `^26.15.0`.
  
  New `create-ebi` apps also pin `@ngrok/app-server` 0.5.6, `vite` 8.4.2, and `@tanstack/react-query` 5.108.7.

### Patch Changes

- [#40](https://github.com/ngrok/ebi/pull/40) [`f44bef2`](https://github.com/ngrok/ebi/commit/f44bef29390df6fb1179713d499584a30ead15a5) Thanks [@cody-dot-js](https://github.com/cody-dot-js)! - Add `create-ebi`, which starts a new ebi app on mantle. `pnpm create ebi my-app` copies the site template: prerendered pages and a form. `--template app` copies the app template: client routes with TanStack Query, and a server route with a form. Each app has an `AGENTS.md` and a `.mcp.json` that connects the ebi and mantle MCP servers.

- [#225](https://github.com/ngrok/ebi/pull/225) [`d4dd55e`](https://github.com/ngrok/ebi/commit/d4dd55e14eec3bd97ff2f730a87a48f0cc857814) Thanks [@cody-dot-js](https://github.com/cody-dot-js)! - The `create-ebi` templates now pin `@ngrok/mantle` 0.102.0 and `@ngrok/mantle-vite-plugins` 1.4.1. Mantle 0.101.0 removed `useInitialHtmlThemeProps`, so the root layout now renders `<html>` itself with `getInitialHtmlThemeProps`, and the templates no longer have the client `app/document.tsx`. With 0.102.0, a server component can also render mantle's `<Label>`, and `vite dev` no longer fails when a server layout imports mantle's `Toaster`. The mantle guide no longer shows the client `Document` workaround.

- [#226](https://github.com/ngrok/ebi/pull/226) [`9202cce`](https://github.com/ngrok/ebi/commit/9202ccedd7cdf90239c52730a50023a61bf56413) Thanks [@cody-dot-js](https://github.com/cody-dot-js)! - The `create-ebi` templates now use `mantleSourcesPlugin` in place of `mantleThemePrunePlugin`. In `vite build`, it keeps only the mantle classes that the server and client components reach. On ebi's mantle test app, the CSS goes from 42.4 KB to 13.0 KB gzip, and the pages look the same. The mantle guide no longer says to leave the plugin out.
