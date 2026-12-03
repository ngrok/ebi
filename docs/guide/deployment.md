# Deployment

`vite build` writes two directories:

- `build/client`: static files. This includes each prerendered page, each segment payload (`<build.assetsDir>/ebi/<build ID>/*.rsc`), and the hashed JavaScript and CSS. A CDN can serve all of them. Segment files are immutable, and a prerendered route is public: do not prerender a route that needs a session.
- `build/server`: the server. `build/server/index.js` exports `{ fetch }`, a standard `(Request) => Response` handler.

A prefetched navigation reads segment files from `build/client`, so it reaches no server when a CDN serves them.

## On Node.js with `@ngrok/app-server` (recommended)

app-server adds compression, the security headers, logs, health checks, and graceful shutdown.

```sh
pnpm add -E @ngrok/app-server
```

```ts
// vite.config.ts
import { ebiAdapter } from "@ngrok/ebi/app-server/vite";
import { ebi } from "@ngrok/ebi/vite";
import { appServer } from "@ngrok/app-server/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [ebi({ routes: "./app/routes.ts" }), appServer({ framework: ebiAdapter() })],
});
```

Put `ebi()` before `appServer()`. Without it, the server fails with `EBI_APP_SERVER_MODULE`.

```sh
pnpm exec vite build
PORT=3000 node build/server/ssr/app-server.js
```

The server build runs with no install, so a Docker image needs only `build/` and Node.js.

## On Vercel

app-server's `vercel()` host deploys the same build as one Vercel Function:

```ts
import { vercel } from "@ngrok/app-server/vercel/vite";

appServer({ framework: ebiAdapter(), host: vercel() });
```

Then run `vercel deploy --prebuilt`. The fixtures test only the Node.js host, so check a Vercel deploy in a preview first.

## On another host

Any host that takes a `fetch` handler can run `build/server/index.js`. Serve `build/client` as static files first, and send each other request to the handler:

```ts
import server from "./build/server/index.js";

export default { fetch: (request: Request) => server.fetch(request) };
```
