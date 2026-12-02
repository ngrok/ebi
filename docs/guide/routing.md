# Routing

The route table in `app/routes.ts` is the one source of the app's URLs. The Vite plugin reads it at build and in development, and the CLI reads it for `ebi routes`.

## Layouts and routes

```ts
import { layout, route } from "@ngrok/ebi";

export default [
	layout("root", { server: () => import("./root") }, [
		layout("shell", { server: () => import("./shell") }, [
			route("endpoints", "/endpoints", { client: () => import("./endpoints") }),
			route("endpoint", "/endpoints/:endpointId", { client: () => import("./endpoint") }),
			route("usage", "/usage", { server: () => import("./usage") }),
		]),
	]),
];
```

- `layout(id, options, children)` wraps its children. A navigation between two children keeps the layout, its state, and its DOM.
- `route(id, path, options)` is a page. `path` is absolute. `:name` is a param, and a trailing `*` matches the rest of the path into the `*` param.
- Each `id` is unique. It is the cache key of the segment, so do not reuse one for a different page.
- The first route that matches wins, in table order.

## Server routes and client routes

Each route has `server` or `client`, never both.

|                           | Server route (`server: () => import(...)`) | Client route (`client: () => import(...)`) |
| ------------------------- | ------------------------------------------ | ------------------------------------------ |
| Renders                   | On the server, as React Server Components  | In the browser                             |
| JavaScript in the browser | None for the route itself                  | The route's module                         |
| Data                      | A `loader`, or `async` server components   | TanStack Query, declared with `prefetch`   |
| Forms                     | An `action`, with or without JavaScript    | Your own mutation code                     |
| Use it for                | Content, marketing pages, forms            | Dashboards and other interactive pages     |

A layout is always a server route. A client component inside a server route is a module with `"use client"` at the top, as in any RSC app.

A route module's default export is the page component. A server route's component gets `params`, `loaderData`, and `actionData`. A client route's component gets `params`.

## Links and navigation

A link is a plain `<a href>`. The router enhances it from a document listener, so a server component renders links with no client code.

- Hover or focus on a link for 65 ms prefetches the next page's segments and its route queries. The click then renders from the cache, with no request.
- `NavLink` from `@ngrok/ebi/client` adds `aria-current="page"` to the active link.
- `useNavigate()` navigates from code. `usePrefetch()` prefetches a path, as hover does.
- `useLocation()`, `useSearchParams()`, and `useNavigation()` read the router state in a client component.

## Prerendering

`prerender: true` renders the page at build time.

- A page with no params and no dynamic hole becomes a static HTML file and a static segment file. A CDN serves both.
- A page with params, or with a [dynamic hole](./data-and-queries.md#dynamic-holes), gets a partial prerender (PPR) shell. A request sends the shell at once and streams only the holes.

A prerendered route with params cannot read its params in a `loader` (`EBI_PRERENDER_PARAMS_LOADER`), because one shell serves each URL. Read them in a dynamic hole or in a client route.

## Inspect the table

```sh
ebi routes            # each route, with its kind and flags
ebi routes --json     # the manifest, for scripts and agents
ebi match /endpoints/ep_1   # the segments that render a URL
```
