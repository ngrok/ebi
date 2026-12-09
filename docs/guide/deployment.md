# Deployment

`vite build` writes two directories:

- `build/client`: static files. This includes each prerendered page, each segment payload (`<build.assetsDir>/ebi/<build ID>/*.rsc`), and the hashed JavaScript and CSS. A CDN can serve all of them. Segment files are immutable, and a prerendered segment is public: the same for each visitor. A page that needs a session can still be prerendered when each segment that reads the session has `dynamic: true`. The build writes no file for a `dynamic` segment, and each request renders it.
- `build/server`: the server. With app-server, `build/server/app-server.js` starts it. `build/server/rsc/index.js` exports `{ fetch }`, a standard `(Request) => Response` handler.

A prefetched navigation reads segment files from `build/client`, so it reaches no server when a CDN serves them. A navigation to a page with a `dynamic` segment also fetches that segment from the server.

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
PORT=3000 node build/server/app-server.js
```

The server build runs with no install, so a Docker image needs only `build/` and Node.js.

## On Vercel

app-server's `vercel()` host deploys the same build as one Vercel Function:

```ts
import { vercel } from "@ngrok/app-server/vercel/vite";

appServer({ framework: ebiAdapter(), host: vercel() });
```

Then run `vercel deploy --prebuilt`. The CDN serves the static files and segment files, and the function streams PPR pages and runs actions. The function runs on the Node.js of the build. The fixtures check the output on a local copy of Vercel's routing, and `.github/workflows/vercel-deploy.yml` deploys it to a real project when the repo has the Vercel secrets.

## On another host

Any host that takes a `fetch` handler can run `build/server/rsc/index.js`. Serve `build/client` as static files first, and send each other request to the handler:

```ts
import server from "./build/server/rsc/index.js";

export default { fetch: (request: Request) => server.fetch(request) };
```
