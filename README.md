# @ngrok/ebi

A React Server Components framework on [Vite](https://vite.dev) for marketing sites and web apps. It is built on [`@vitejs/plugin-rsc`](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-rsc).

- **Partial prerendering (PPR):** the build writes a static shell for each page. A request sends the shell at once and streams only the dynamic holes.
- **Navigations with no request:** the client router keeps a cache of segments. A hover or focus prefetches the segments and the route's queries. The click then renders from the cache, with no request.
- **TanStack Query built in:** a route declares its queries once. The router prefetches them on intent, and the server streams them into the first document with a time budget. A query that misses the budget resumes in the browser on the server's own request, so the browser does not start the request again.
- **Loaders and actions:** a server route has a `loader` and an `action`. A form works with no JavaScript, and with JavaScript it submits in place.
- **Near-zero client JavaScript:** a server route sends no route code to the browser. A client route sends only its own code.

> Status: `0.x`, a prototype. The API can change in each minor release. See [What is not done](#what-is-not-done).

## Install

```sh
pnpm add -E @ngrok/ebi @vitejs/plugin-rsc react react-dom vite
pnpm add -E @tanstack/react-query # for client routes with queries
```

## Set up

```ts
// vite.config.ts
import { ebi } from "@ngrok/ebi/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [ebi({ routes: "./app/routes.ts" })] });
```

```ts
// app/routes.ts
import { layout, route } from "@ngrok/ebi";

export default [
	layout("root", { server: () => import("./root") }, [
		route("home", "/", { server: () => import("./home"), prerender: true }),
		route("endpoint", "/endpoints/:endpointId", {
			client: () => import("./endpoint"),
			prefetch: ({ params, prefetch }) => {
				prefetch(endpointQueries.detail(params.endpointId));
			},
			prerender: true,
		}),
	]),
];
```

- `layout(id, options, children)`: a segment that wraps its children. A navigation between the children keeps it.
- `route(id, path, options)`: a page. `server` makes a server route, and `client` makes a client route. A route has one of the two.
- `prerender`: write the page at build time. A page with params or with a dynamic hole gets a PPR shell.
- `prefetch`: the queries that the page mounts first.
- `queryTimeoutMs`: the server's time budget for the queries on a document load. Default 300.

Run `vite dev` and `vite build`. `build/client` goes to a CDN, and `build/server/index.js` exports `{ fetch }`.

## Develop

`vite dev` updates the page in place after each save. The page keeps its client state and its TanStack Query cache:

- A server component, a server layout, or a loader: the router fetches the page's server segments again and renders them in place.
- A client component or a client route: React Fast Refresh swaps the component and keeps its state.
- CSS: Vite swaps the stylesheet.
- The routes file: the router swaps its route table, then fetches the page's server segments again.

## Typed links and search params

Register the route table once, and each link, param, and search param is checked against it. No code generation: the route table is the source.

```ts
// app/routes.ts
const routes = [/* … */] as const;
export default routes;

declare module "@ngrok/ebi" {
	interface Register {
		routes: typeof routes;
	}
}
```

```tsx
import { href } from "@ngrok/ebi";
import { Link, useParams, useSearch } from "@ngrok/ebi/client";

href("/endpoints/:endpointId", { params: { endpointId: "ep_1" }, search: { tab: "logs" } });
<Link to="/endpoints/:endpointId" params={{ endpointId }}>
	Open
</Link>; // a plain <a>, fine in a server component
const { endpointId } = useParams<"/endpoints/:endpointId">();
const { tab } = useSearch<"/endpoints/:endpointId">();
```

- A path that no page has, a missing or misspelled param, and a wrong search param type fail the type check.
- `search` on a route takes any [Standard Schema](https://standardschema.dev) (zod, valibot, arktype). `prefetch`, `loader`, and `useSearch` get its output. Invalid params throw `EBI_SEARCH_INVALID`.
- A page with a `search` schema caches one payload for each query; other pages ignore the query.

## Serve with `@ngrok/app-server`

ebi is a framework adapter of [`@ngrok/app-server`](https://github.com/ngrok/app-server), next to React Router and TanStack Start. app-server adds compression, the security headers, logs, health checks, and the `node` and `vercel` hosts.

```ts
// vite.config.ts
import { ebiAdapter } from "@ngrok/ebi/app-server/vite";
import { ebi } from "@ngrok/ebi/vite";
import { appServer } from "@ngrok/app-server/vite";

export default defineConfig({
	plugins: [ebi({ routes: "./app/routes.ts" }), appServer({ framework: ebiAdapter() })],
});
```

`node build/server/ssr/app-server.js` starts the server. Static pages and segment files (`/_ebi/s/*.rsc`) are files of the client build, so a CDN serves them, and a prefetched navigation reaches no server. With `appServer({ host: vercel() })`, the same build deploys to Vercel.

## Dynamic holes

```tsx
import { dynamic, request } from "@ngrok/ebi/server";

async function Region() {
	await dynamic(); // the build stops here, so the Suspense fallback goes into the shell
	return <p>Prices for {request().headers.get("x-region")}</p>;
}
```

## For agents

- `ebi routes [file] [--json]` prints the route manifest.
- `ebi explain <code> [--json]` prints the cause and the fix of an error. Each framework error is an `EbiError` with a stable `code` and a `fix`.
- `ebi match <url> [--json]` prints the segments that render a URL, with their cache keys and params.
- `ebi add route <id> <path> [--client] [--parent <layout>] [--module <file>]` adds a route to `routes.ts` and writes its module. The edit keeps the file's comments and format. A server route is the default.
- Each command reads `app/routes.ts`. Pass `--routes <file>` for another file. The CLI does not read `vite.config.ts`, so an import in the routes file cannot use an alias from it.
- `ebi mcp` serves the same commands as [MCP](https://modelcontextprotocol.io) tools on stdio: `routes`, `match`, `explain`, `errors`, `add_route`, and `build`. `build` runs `vite build` and returns each `EBI_` code in the output with its fix, and the gzip size of the client JavaScript. Run it from the app root:

  ```sh
  claude mcp add --scope project ebi -- npx @ngrok/ebi mcp   # Claude Code
  amp mcp add --workspace ebi -- npx @ngrok/ebi mcp          # Amp
  ```

  Other clients take `{ "command": "npx", "args": ["@ngrok/ebi", "mcp"] }`, in the app's workspace settings. Name the scoped package: `npx ebi` outside the app finds an unrelated package.

- [AGENTS.md](./AGENTS.md) is the guide for agents that work on this repo.

## Benchmarks

`pnpm run bench` builds the app fixture and its React Router 8 twin (the same pages, with loaders and `prefetch="intent"`) and measures them in Chromium. Each round loads `/endpoints` as a document, reads its Core Web Vitals, and then clicks a link to `/endpoints/ep_0003`, once cold and once after a hover. Medians of 5 rounds, Chromium 157 on one Linux machine:

| Profile | Variant        |   TTFB |    FCP |    LCP | CLS |   TBT |   INP | JS (gzip) | Cold navigation | Prefetched navigation | Requests (prefetched) |
| ------- | -------------- | -----: | -----: | -----: | --: | ----: | ----: | --------: | --------------: | --------------------: | --------------------: |
| Desktop | ebi            |   5 ms |  28 ms | 324 ms |   0 |  0 ms |  8 ms |   89.2 KB |           40 ms |                 16 ms |                     0 |
| Desktop | React Router 8 |  57 ms |  84 ms |  84 ms |   0 |  0 ms | 16 ms |  109.6 KB |           48 ms |                 46 ms |                     1 |
| Mobile  | ebi            | 152 ms | 228 ms | 228 ms |   0 | 61 ms | 40 ms |   89.2 KB |          200 ms |                 33 ms |                     0 |
| Mobile  | React Router 8 | 152 ms | 248 ms | 248 ms |   0 | 43 ms | 56 ms |  109.6 KB |          235 ms |                217 ms |                     1 |

How we measured:

- **Core Web Vitals** come from `PerformanceObserver` in the page, as Chrome reports them: TTFB from the navigation entry, FCP, LCP up to the first input, CLS as the largest session window, and TBT as the time over 50 ms of each long task that ends after FCP. INP is the cold click's interaction, from the input to the next paint.
- **A navigation's time** runs from the click event of a real mouse click to the first DOM change that shows the page's heading, read with `performance.now()` in the page.
- **"Mobile"** is the Lighthouse mobile profile: a 412 × 823 viewport, a 150 ms round trip, 1.6 Mbps down, and a 4× slower CPU, applied in the browser.
- The fixture API waits 30 ms for a detail and 50 ms for a list. The ebi JavaScript includes TanStack Query, and the React Router JavaScript does not.

CI runs the benchmark on each pull request, writes the tables to the job summary, and uploads the samples as the `bench` artifact. `pnpm run bench --check` fails when an ebi median is over its budget in [`test/bench-budgets.ts`](./test/bench-budgets.ts).

## What is not done

- Error boundaries and not-found pages.
- Cache invalidation after a mutation: a `revalidate` by key.
- A CSP nonce and an auth check that also protects prerendered segments.
- A deploy test on the `vercel()` host. The fixtures check the `node` host only.
- Routes with no React Server Components: today each route goes through the RSC render.

## License

MIT
