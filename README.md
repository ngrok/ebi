# @ngrok/ebi

A React Server Components framework on [Vite](https://vite.dev) for marketing sites and web apps. It is built on [`@vitejs/plugin-rsc`](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-rsc).

- **Partial prerendering (PPR):** the build writes a static shell for each page. A request sends the shell at once and streams only the dynamic holes.
- **Navigations with no request:** the client router keeps a cache of segments. A hover or focus prefetches the segments and the route's queries. The click then renders from the cache, with no request.
- **TanStack Query built in:** a route declares its queries once. The router prefetches them on intent, and the server streams them into the first document with a time budget. A query that misses the budget resumes in the browser on the server's own request, so the browser does not start the request again.
- **Loaders and actions:** a server route has a `loader` and an `action`. A form works with no JavaScript, and with JavaScript it submits in place.
- **Near-zero client JavaScript:** a server route sends no route code to the browser. A client route sends only its own code.

**[Read the guide](./docs/guide/README.md)**: getting started, routing, data and TanStack Query, actions and forms, deployment, migrating from React Router 8, and the tools for agents.

> Status: `0.x`, a prototype. The API can change in each minor release. See [What is not done](#what-is-not-done).

## Install

```sh
pnpm add -E @ngrok/ebi @ngrok/app-server @vitejs/plugin-rsc react react-dom vite
pnpm add -E @tanstack/react-query # for client routes with queries
```

## Set up

```ts
// vite.config.ts
import { appServer } from "@ngrok/app-server/vite";
import { ebiAdapter } from "@ngrok/ebi/app-server/vite";
import { ebi } from "@ngrok/ebi/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [ebi({ routes: "./app/routes.ts" }), appServer({ framework: ebiAdapter() })],
});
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
- `dynamic`: on a `route()` or a `layout()`, render the segment for each request, as a hole of the PPR shell. The build runs no loader and no `meta` of it, and the shell holds its `HydrateFallback` (a `"use client"` export). A request sends the shell before any loader runs, then streams in only the `dynamic` segments. The other segments of the page are the build's. The route needs a server module; the pages under it can be client routes.
- `prefetch`: the queries that the page mounts first. A layout can declare its own, and the server runs those of each route of the page for a document. A root layout that declares `prefetch` holds the first byte of each document under it until its queries answer, because no `Suspense` boundary can be above it; declare them in a layout under a boundary to send the document at once. TanStack Query loads in the browser only when a route declares `prefetch`; pass `ebi({ routes, query: true })` to use Query with no `prefetch`. Pass `query: { client: "./app/query-client.ts" }` to use the app's own `QueryClient`.
- `intent: false`: hover, focus, and touch on a link to the page do not prefetch it, so its loader runs only on the click. Pages only.
- `queryTimeoutMs`: the server's time budget for the queries on a document load. Default 300.

Run `app-server start` in development and `vite build` for production. `app-server start` runs Vite inside the `@ngrok/app-server` pipeline, so development gets the same headers, CSP, and plugins as production. Plain `vite dev` stops with `EBI_DEV_NEEDS_APP_SERVER`. `build/client` goes to a CDN, and `build/server/rsc/index.js` exports `{ fetch }`.

## Develop

`app-server start` updates the page in place after each save. The page keeps its client state and its TanStack Query cache:

- A server component, a server layout, or a loader: the router fetches the page's server segments again and renders them in place.
- A client component or a client route: React Fast Refresh swaps the component and keeps its state.
- CSS: Vite swaps the stylesheet.
- The routes file: the router swaps its route table, then fetches the page's server segments again.

An error opens Vite's error overlay. For an `EbiError`, the overlay shows the code, the cause, the fix, and the `ebi explain` command. A request that fails with no route boundary gets a 500 page that states the error as text, so an agent that fetches the URL reads it too. After the next save, the page reloads or renders again by itself.

The dev server loads React's server code as soon as it listens, so the first page that you open is fast. `pnpm run bench:dev` measures the dev server on the dev fixture:

| Measure                                                           |     Time |
| ----------------------------------------------------------------- | -------: |
| Page opened 2 s after the server starts, from the click           |   224 ms |
| Page opened at once, from the start (warm dependency cache)       |  1425 ms |
| Update after a save: server page, server layout, client component | 30–41 ms |
| Update after a save: CSS                                          |    13 ms |

How we measured: `app-server start`, medians of 5 rounds, Chromium on one Linux machine. An update runs from the file write to the DOM change that the page sees.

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
- `<Link preventScrollReset>` and `navigate(to, { preventScrollReset: true })` keep the scroll offset, such as for a tab or a filter. A fragment that the next page shows still wins, as in React Router.
- `<Link viewTransition>` and `navigate(to, { viewTransition: true })` show the next page in a view transition of the document. `useViewTransitionState(href)` returns `true` while a view transition from or to that path runs. With no browser support, or with reduced motion, the page shows with no animation.
- A navigation to a new path reads out the new page's title to a screen reader, as a document load does. A navigation that opens the page at the top also starts the next Tab there; `preventScrollReset`, back, forward, and a fragment keep the focus.
- `search` on a route takes any [Standard Schema](https://standardschema.dev) (zod, valibot, arktype). `prefetch`, `loader`, and `useSearch` get its output. Invalid params send a 400 to the nearest `ErrorBoundary` (`EBI_SEARCH_INVALID`).
- A page with a `search` schema, and a server page that is not prerendered, caches one payload for each query: its loader reads the query. A prerendered page and a client page ignore the query.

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

`node build/server/app-server.js` starts the server. Static pages and segment files are files of the client build, so a CDN serves them, and a prefetched navigation reaches no server. Segment files go in `<build.assetsDir>/ebi/<build ID>/`, so app-server sends them with an immutable cache, and a new build never serves the segment of an earlier one. With `appServer({ host: vercel() })`, the same build deploys to Vercel, and the CDN serves the static pages (with `cdnPages`) and the segment files.

### Deploy to Vercel

```ts
// vite.config.ts
import { vercel } from "@ngrok/app-server/vercel/vite";

appServer({ framework: ebiAdapter(), host: vercel({ cdnPages: true }) });
```

`vite build` writes `.vercel/output`. Deploy it with `vercel deploy --prebuilt`. The CDN serves each static page, each segment file, and each asset, so a prefetched navigation and a cold navigation to a static page call no function. One function streams each PPR and rendered page and runs each action. The fixture checks build `test/fixtures/site-vercel` and serve its output with a local copy of Vercel's routing. The `Vercel Deploy Check` workflow deploys the same build to a real Vercel project when the repo has the secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID`.

A prerendered route is public. Its segment files are assets, so a `beforeStatic` check of app-server does not run for them, also with `cdnPages: false`. A private page can use PPR when its session-dependent segments are `dynamic`: the build writes no file for those.

### A Content Security Policy

Set `contentSecurityPolicy` in app-server's `server.ts`. ebi gives each document the trust that app-server's policy expects:

```ts
// server.ts
import { createServer, defaultPlugins } from "@ngrok/app-server";

export default createServer({
	plugins: defaultPlugins({
		contentSecurityPolicy: {
			policy: ({ scriptSrc }) => `script-src ${scriptSrc}; object-src 'none'; base-uri 'none'`,
		},
	}),
});
```

- **A rendered page** and **a PPR page:** each inline script that ebi or React writes, the Flight payload included, gets the request's nonce. A PPR shell goes out with each request's own nonce, not a nonce of the build. When React writes a reveal script into a shell, such as for an image in a `ViewTransition`, the build keeps no shell for the page, and each request renders it. A script in raw HTML, such as CMS content in `dangerouslySetInnerHTML`, gets no nonce, so the CSP blocks it.
- **A static page:** app-server trusts its inline scripts by their hashes. The page has no nonce, because each visitor reads the same file.
- **Your own inline script** in a server component, such as a theme script: give it `nonce()` from `@ngrok/ebi/server`. It is `undefined` with no CSP. In a PPR shell each request fills it in, and a static page drops it. `nonce()` matches the document only: after a client navigation, React does not run a script that it adds, and a `<style nonce={nonce()}>` has the nonce of another request, so the CSP blocks it. Put such a style in a stylesheet.
- **Your own inline script** in a client component, such as the theme script of a client root layout: give it `useNonce()` from `@ngrok/ebi/client`. It returns what `nonce()` returns, so a PPR shell holds the placeholder that each request fills in. Not app-server's `cspNonce()`: it is `undefined` at build, so the shell loses the nonce and the CSP blocks the script. Give it only to a `nonce` prop, and do not branch on it: in a prerender it is the placeholder. As with `nonce()`, React does not run a script that it adds after a client navigation. React DOM before 19.3 logs a hydration warning for the nonce, because the browser hides the attribute.

The adapter reads the nonce from app-server's request context. On another host, give it to the handler: `fetch(request, { nonce })`. A nonce that is not base64 throws `EBI_CSP_NONCE`.

## Auth and caches

The build renders each prerendered page and segment with no visitor, and everyone can read what it writes. So private data stays out of the build:

- `request()` throws `EBI_REQUEST_AT_BUILD` in a prerender, and the build fails, also when the app catches the error. In a loader, use the path and the search params of the `url` argument. Read the session in a component after `await dynamic()`, in a hole that each request renders. Or do not prerender the route.
- The URL of a prerender has a made-up origin. A prerendered route that puts it into static output, such as a canonical link from `url.href`, stops the build with `EBI_PRERENDER_ORIGIN`. Make an absolute URL from the site's origin in the app's configuration.
- Check the session in each `loader`, `action`, and hole that reads private data, as in React Router. A hole's check guards the output of that hole only, not the routes under it.
- A check that keeps the pages under a layout from a visitor goes in the layout's `loader`. When that loader redirects or throws, the document holds no data of the `prefetch` of the layout or of a route under it. A check in a component does not do that: a server component that calls `notFound()` or throws at render time, and a check in a hole after `await dynamic()`, refuse after the server started the queries of the routes under it, and a document for a browser can hold their data. When the component of a `dynamic` route throws a `Response`, the server ends the queries of that route and of each route under it, and sends no data of a query that ends after that. Data that left before stays with the visitor. In development, a `dynamic` layout whose component throws a `Response` fails with `EBI_DYNAMIC_RENDER_RESPONSE`.
- A `queryFn` of a `prefetch` checks its own access, and has no side effect. The server starts the queries of a page together with the loaders of the page and of its layouts, so a `queryFn` runs also for a visitor that a loader then refuses. Its signal then aborts, and its data is not sent.
- A loader of a segment that is not `dynamic` runs once, at build, with an anonymous request. Whatever it returns is in the shell and its segment file for every visitor, also a token that it fetches, such as a CSRF token, and `process.env` that it reads. Put per-request data in a `dynamic` segment.
- A private page can use PPR when each segment that reads the session is `dynamic`, such as a session layout: `layout("app", { server, dynamic: true }, [...])`. The shell goes out at once with its fallback, and the layout's loader runs for each request. Do the cheap check, such as a cookie, in a `beforeStatic` plugin, so a visitor with no session gets a redirect before the shell. A redirect that the loader throws after the shell went out reaches the browser in the stream: the router follows it, and with no JS a `<meta http-equiv="refresh">` does. A `notFound()` there renders the boundary in place, with status 200. A `dynamic` loader that sets a header or a status with `data()` throws `EBI_DYNAMIC_HEADERS`, because the shell sent them already.
- To keep a whole section from visitors with no session, such as an app shell at `/app`, add the check as a `beforeStatic` plugin of app-server ([Protect pages](https://github.com/ngrok/app-server#protect-pages)). It then runs before each static page and each request to ebi. The client router loads a page's data at the page's path with `/_ebi` at the end, such as `/app/usage/_ebi`, so a prefix check of the path covers it too. Collapse repeated slashes of the path before you test the prefix. The check in each loader stays the guard that counts. On Vercel, `cdnPages` keeps such a page in the function, because the check refuses the build's anonymous request.

When a session ends while a page is open, answer as frontend's dashboard does: a redirect to the login page for a document, and a 401 with `no-store` for a navigation payload or an action that the router sends. The router then loads the target as a document, so the browser follows the redirect. The router tells this 401 from an action's or a loader's own 401 by its `content-type`: only ebi sends Flight or its JSON payload type, and the router renders those as the page's error or data. When middleware redirects a payload request or an action instead, the router also loads the target as a document. It does not send the form again, so the visitor submits it again after the login. A prefetch of a payload or a segment file keeps no 401 or redirect, and follows neither. The JavaScript of a client route loads with `import()`, which follows a redirect: do not redirect requests under the assets directory. A redirect to another origin, from a loader or an action, also gets a document load with `location.assign()`.

Segment files are public, immutable files under the assets directory, as each JavaScript chunk is. Every other response has a cache header that no shared cache keeps:

| Response                                             | `Cache-Control`                                    |
| ---------------------------------------------------- | -------------------------------------------------- |
| Static page                                          | `public, max-age=0, must-revalidate` (app-server)  |
| Segment file                                         | `public, max-age=31536000, immutable` (app-server) |
| PPR, rendered, error, or 404 page                    | `private, no-store`                                |
| Navigation payload (`<page>/_ebi`) and action answer | `private, no-store`                                |
| 405                                                  | `no-store`                                         |

A `Response` that an action returns and a redirect from a loader get `private, no-store` when they have no `Cache-Control`. A redirect to the client router keeps its `Set-Cookie` headers, and no other header. A response that sets a cookie gets `private, no-store`, also when it or a layout sets a public `Cache-Control`. A redirect keeps its own headers over the headers of a layout's `data()`, and it sends its cookies after the layouts' cookies. A loader's other `Response` renders the route's `ErrorBoundary` with its status. A route under `/api/` sets its own cache header.

The router keeps navigation payloads in memory, so the browser's HTTP cache needs none of them. `no-store` does not clear that memory: after a logout, go to the next page with a full document load, such as a redirect from a form with no JavaScript or `location.assign()`. The browser can also restore an earlier page from its back/forward cache with no request. On a page that shows private data, reload when a `pageshow` event has `persisted: true`.

A navigation payload's URL is one segment below its page, so a cookie path can reach one and not the other. A cookie with `Path=/blog/` reaches `/blog/_ebi` and not `/blog`, so give a cookie that a loader reads a `Path` with no trailing slash, such as `Path=/blog`. A cookie with no `Path` that ebi's payload answer sets gets the path that the page's document would give it, such as `/settings` for `/settings/theme`. A page whose path above the last `/` has a `;` or is over 1024 bytes loads as a document, because no `Path` can hold it. An answer that host middleware makes, such as a 401 from app-server, does not pass through ebi, so give its cookies an explicit `Path`.

## Actions and cross-site requests

A `POST` runs an action only when its `Origin` is the request's origin: the same scheme, host, and port. Each browser sends `Origin` on a form submit, with or without JavaScript, so another site cannot submit a form of the app with the visitor's cookies (CSRF). Any other `POST` gets a 403 with `EBI_ACTION_ORIGIN`, and the action does not run. It is React Router's `allowedActionOrigins` rule, and it fails closed as frontend's `assertSameOriginBrowserRequest` does.

Behind a proxy, the server sees the proxy's request. Set app-server's `trustForwardedProto` when the proxy ends TLS, and list the public hosts when it changes the host:

```ts
ebi({ routes: "./app/routes.ts", allowedActionOrigins: ["example.com", "*.previews.example.com"] });
```

A `*.` entry matches one label. An entry matches the host in any spelling, such as an IDN or its punycode.

- A page with `Referrer-Policy: no-referrer` makes the browser send `Origin: null` on a form submit with no JavaScript, and ebi refuses it. Use app-server's default, `strict-origin-when-cross-origin`, or another policy that sends the origin.
- Keep the auth check in each action: the origin check stops cross-site forms, not a visitor with no session.

## Errors, not-found pages, and redirects

A route module can export an `ErrorBoundary`: a `"use client"` component that renders in place of the route when the route's loader or component throws, or when a child with no boundary of its own throws. These are the rules of React Router.

```tsx
// app/error-boundary.tsx
"use client";
import { isRouteErrorResponse, useRouteError } from "@ngrok/ebi/client";

export function ErrorBoundary() {
	const error = useRouteError();
	return isRouteErrorResponse(error) ? (
		<h1>
			{error.status} {error.statusText}
		</h1>
	) : (
		<h1>Something went wrong</h1>
	);
}
```

```tsx
// app/endpoint.tsx, a server route
import { notFound } from "@ngrok/ebi/server";
export { ErrorBoundary } from "./error-boundary";

export async function loader({ params }) {
	return (await getEndpoint(params.id)) ?? notFound();
}
```

- `notFound()` in a loader or a server component sends a 404, and `useRouteError()` returns `{ status: 404, statusText: "Not Found" }`. A thrown `Response` works the same way with its own status.
- Search params that a route's `search` schema rejects send a 400, and `useRouteError()` returns `{ status: 400, statusText: "Bad Request", data: { issues } }`.
- Each other error sends a 500. In production, `useRouteError()` gets the message `Unexpected Server Error`, so a page does not show server internals. In development, it gets the error's message and stack.
- A URL that matches no route sends a 404 and renders the outer layout's `ErrorBoundary`. A catch-all page (`route("*", "/*", …)`) can call `notFound()` instead.
- With no `ErrorBoundary` on the page, ebi renders its own error page.
- `redirect()` from a loader or an action, thrown or returned, redirects a document load and a client navigation.
- The server renders the boundary and sends the status, so error pages work with no JavaScript.
- A partially prerendered page sends its 200 with the shell, before its holes render. If a hole fails, the boundary renders in place, and the status stays 200.
- Each page that shows a route error gets `<meta name="robots" content="noindex">`, so a search engine does not index it, also when its status is 200.

The boundary of a root layout that renders `<html>` must render `<html>` too, because it renders in place of the layout.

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

  Other clients take `{ "command": "npx", "args": ["@ngrok/ebi", "mcp"] }`, in the app's workspace settings. Name the scoped package: `npx ebi` outside the app finds an unrelated package. The server's instructions send an agent to mantle's MCP server (`https://mantle.ngrok.com/mcp`) and `llms.txt` for UI components.

- [AGENTS.md](./AGENTS.md) is the guide for agents that work on this repo.

## Benchmarks

`pnpm run bench` builds the app fixture and three twins with the same pages, and measures them in Chromium:

- **React Router 8:** loaders and `prefetch="intent"`.
- **TanStack Start:** loaders that call server functions, and `defaultPreload: "intent"`.
- **Next.js 16:** Cache Components and Partial Prefetching. The list and the detail are per-request data in a `Suspense` hole, and links keep the default prefetch, which loads each route's shell when the link is in the viewport.

Each round loads `/endpoints` as a document, reads its Core Web Vitals, and then clicks a link to `/endpoints/ep_0003`, once cold and once after a hover. Medians of 5 rounds, Chromium 157 on one Linux machine:

| Profile | Variant        |   TTFB |    FCP |    LCP | CLS |    TBT |   INP | JS (gzip) | Cold navigation | Prefetched navigation | Requests (prefetched) |
| ------- | -------------- | -----: | -----: | -----: | --: | -----: | ----: | --------: | --------------: | --------------------: | --------------------: |
| Desktop | ebi            |   5 ms |  28 ms |  72 ms |   0 |   0 ms | 16 ms |   90.2 KB |           39 ms |                 16 ms |                     0 |
| Desktop | React Router 8 |  57 ms |  80 ms |  80 ms |   0 |   0 ms | 16 ms |  109.6 KB |           48 ms |                 47 ms |                     1 |
| Desktop | TanStack Start |  56 ms |  80 ms |  80 ms |   0 |   0 ms | 16 ms |  108.4 KB |           49 ms |                  8 ms |                     0 |
| Desktop | Next.js 16     |   5 ms |  24 ms | 324 ms |   0 |   0 ms | 16 ms |  135.2 KB |          319 ms |                320 ms |                     1 |
| Mobile  | ebi            | 151 ms | 228 ms | 228 ms |   0 |  59 ms | 32 ms |   90.2 KB |          200 ms |                 30 ms |                     0 |
| Mobile  | React Router 8 | 151 ms | 220 ms | 220 ms |   0 |  37 ms | 48 ms |  109.6 KB |          230 ms |                216 ms |                     1 |
| Mobile  | TanStack Start | 151 ms | 220 ms | 220 ms |   0 |  66 ms | 48 ms |  108.4 KB |          232 ms |                 39 ms |                     0 |
| Mobile  | Next.js 16     | 151 ms | 212 ms | 520 ms |   0 | 151 ms | 32 ms |  135.2 KB |          215 ms |                213 ms |                     1 |

How we measured:

- **Core Web Vitals** come from `PerformanceObserver` in the page, as Chrome reports them: TTFB from the navigation entry, FCP, LCP up to the first input, CLS as the largest session window, and TBT as the time over 50 ms of each long task that ends after FCP. INP is the cold click's interaction, from the input to the next paint.
- **A navigation's time** runs from the click event of a real mouse click to the first DOM change that shows the page's heading, read with `performance.now()` in the page.
- **Server CPU** comes from `pnpm run bench:cpu`, its own CI job: 50 clients send `GET /endpoints` and read each body. Each server runs on the two threads of one core, and the load comes from the other cores. Each process gets a 3 s warm-up, and then the servers take turns, each with an unmeasured 1 s load and then its measured window. The turns go round in a cycle, forward in one process and back in the next, so no server follows its own window. A window counts the server's CPU time until the server is quiet again, so its garbage collection after the load counts as its own. The CPU time is from `/proc`, for the process and its children, over the requests. The table shows 2 processes of each framework.
- **The server CPU check** counts the instructions of one `/endpoints` request of ebi and of its own merge base, which CI builds on the same runner from this branch's fixture source. When the base cannot build that fixture, the check does not run and says that the branch sets a new baseline. Each count runs the app's handler in one Node process under Valgrind's callgrind, with V8's `--predictable`, `--predictable-gc-schedule`, and `--no-incremental-marking` flags. V8 sizes incremental marking steps by time, and Valgrind's speed moves with the runner's load, so with incremental marking a count moved with the load. Marking in one pass keeps its cost in the count. The count puts a `wait` on `globalThis` in place of the fixture API's clock, and the API answers in the next turn of the event loop in place of after 50 ms, so no count depends on the clock; ebi's and React's own timers stay. Then `/endpoints` has a 1 h query budget, so a slow turn under Valgrind cannot miss the budget; its timer still starts and stops. The count checks once that the page has its 20 endpoint links. It counts 200 and then 1,200 requests after 200 unmeasured ones, and takes the difference over 1,000 requests. Each request ends in a turn of the event loop, as a served request does. A full garbage collection starts the counted window and another ends it, so no collection crosses an edge of the window. Both counts run the two forced collections, so the difference drops them. The scavenges and each major collection inside the window stay in the count. A control is the merge base with one more request for each 10, so a regression reads the same whether the branch got faster or slower. The check fails when ebi runs more than `serverCpuVsBase` of its base's instructions, or when the control reads under that budget. Why instructions, not CPU time: CPU time moves with the runner. With the same code, ebi read 1.08 to 1.12 of TanStack Start's CPU time on an AMD EPYC 7763 and 1.13 to 1.25 on an EPYC 9V45, and 0.942 to 1.038 of its own merge base. Three counts of one build were 0.13% apart, two checkouts of the same code read 1.003, and the control read 1.07. The count does not include the HTTP server or compression. A second count runs 10 requests at a time, and the API waits one turn of the event loop for each millisecond of its latency, so the objects of a waiting request live while the others allocate, as on a loaded server. It is report-only: React's `setTimeout(0)` flush makes it land on one of about 3 GC levels at random, so counts of the same code read up to 4% apart. Do not gate on it.
- **The load test** (`pnpm run bench:load`, not in CI) drives each server's `/endpoints` with [`oha`](https://github.com/hatoo/oha), the load generator that `mise.toml` installs. Each server runs as one process. It reports requests/s, p50, p95, and p99 latency, the error rate, server CPU per request, and peak RSS, at concurrency 50 and at saturation. For saturation it finds the concurrency of the most requests/s of 100, 200, 400, and 800, then runs there 4 times as long. Why: Node accepts one connection for each turn of the event loop, so at saturation the last of oha's connections start about 10 s late. In a short run those first requests set the p99 of each server. The CPU time counts each thread of the server, such as GC and libuv threads, so 1,000 ÷ CPU ms per request is not a limit for one process.
- **"Mobile"** is the Lighthouse mobile profile: a 412 × 823 viewport, a 150 ms round trip, 1.6 Mbps down, and a 4× slower CPU, applied in the browser.
- The fixture API waits 30 ms for a detail and 50 ms for a list. The ebi JavaScript includes TanStack Query, and the other variants' JavaScript does not. ebi's fixture also uses a Query client on the server, as ngrok's apps do: it prefetches the page's queries in the RSC render and reads them in the HTML render, about 0.04 ms of server CPU per request. The TanStack Start and React Router fixtures give the data from a loader, with no Query client.
- Next.js prefetches the detail route's shell for each link in the viewport, so its cold click is not cold. On desktop, its navigation shows the hole's fallback at about 20 ms and the page at about 320 ms, because React shows content no sooner than 300 ms after a fallback. The same hold sets its LCP: its FCP is the fallback, and the list shows 300 ms later.
- Every variant sends its responses with no HTTP compression, and in every variant the `Endpoints` heading renders with the list's data.

CI runs the benchmark on each pull request, writes the tables to the job summary, and uploads the samples as the `bench` artifact. `pnpm run bench --check` fails when an ebi median is over its budget in [`test/bench-budgets.ts`](./test/bench-budgets.ts).

### Memory

`pnpm run bench:memory` measures the memory of the same four apps, and whether it grows with use. One run on one Linux machine, Node 26.15 and Chromium 159:

| Variant        | Server heap | Server RSS | Server heap growth for each request | Page heap | Page heap growth for each navigation | DOM nodes and listeners for each navigation |
| -------------- | ----------: | ---------: | ----------------------------------: | --------: | -----------------------------------: | ------------------------------------------: |
| ebi            |     24.8 MB |   123.8 MB |                                23 B |    3.3 MB |                               1.6 KB |                                           0 |
| React Router 8 |     24.3 MB |   115.6 MB |                                18 B |    3.8 MB |                                 3 KB |                                           0 |
| TanStack Start |     26.8 MB |   128.5 MB |                                23 B |    3.7 MB |                               2.2 KB |                                           0 |
| Next.js 16     |     44.6 MB |   183.2 MB |                                59 B |    4.6 MB |                               4.6 KB |                                           0 |

How we measured:

- **The server** gets `GET /endpoints` from 50 clients: 4,000 requests to warm up, then 5 sets of 2,000. A preload in each server process (`test/memory-probe.ts`) answers with `heapUsed + external` after forced collections. The heap is the read after the warm-up, and the growth is the slope of the heap over the 6 reads. A server with more than one process counts each.
- **Each read** collects until the heap stops falling, with a task between two collections. Why: a finalizer runs in a task after its collection and frees more. After 2 collections with no wait, 56 to 157 requests were still in ebi's heap, the reads were up to 0.6 MB apart, and four runs read a growth of 9, 10, 13, and 68 B. Now four runs read 19, 22, 25, and 25 B.
- The growth of each variant in these sets is warm-up. Over 44,000 requests, ebi's heap goes from 24.79 to 25.08 MB in the first 24,000 and then holds within 0.09 MB.
- **The RSS** is one more read after the last set, after a last-resort collection. Why: after a usual collection, V8 keeps the heap pages that it freed and gives them back by its own timer. Before it, the RSS of one build read 219 to 262 MB on a quiet machine, and 208 to 297 MB on a busy one. After it, the reads of 9 runs were within 9 MB of each other, on both. The RSS has no budget: on CI, three reads of one ebi build were 118.7, 125.9, and 123.8 MB on three runners ([#250](https://github.com/ngrok/ebi/issues/250)). The job summary shows it with its anonymous part, its file part, and the runner's CPU.
- The preload turns off V8's bytecode flush in each server. With the flush on, each variant frees about 4 MB one time after 4,000 to 12,000 requests, and a read on each side of that makes the slope negative.
- **A control** proves on each run that the bench shows a leak: a fifth server is ebi with 1,024 B kept for each request on purpose, and the check fails when the bench reads less than 80% of that over ebi's own growth. The run above read 1,084 B, and three more runs read 1,083, 1,075, and 1,077 B.
- **The page** opens `/endpoints` in Chromium, then clicks to `/endpoints/ep_0003` and back: 30 round trips to warm up, then 4 sets of 10. After each set and a forced collection, the bench reads the heap in use (`Runtime.getHeapUsage`) and the DOM nodes and event listeners (`Memory.getDOMCounters`). Each growth is the slope over the 5 reads, for each navigation.
- The 1.6 KB that ebi's page heap grows for each navigation has no cause yet. Each twin grows more, so a part can be the browser's own.

CI runs it on each pull request as the `bench-memory` job. `pnpm run bench:memory --check` fails when ebi is over a memory budget in [`test/bench-budgets.ts`](./test/bench-budgets.ts), or when the control does not show its leak.

## What is not done

- Cache invalidation after a mutation: a `revalidate` by key.
- Routes with no React Server Components: today each route goes through the RSC render.

## License

MIT
