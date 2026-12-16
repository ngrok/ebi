# Data and TanStack Query

ebi has two ways to load data. A server route uses a `loader` or an `async` server component. A client route uses TanStack Query, and the route declares its queries so the router can start them early.

## Loaders in server routes

```tsx
// app/usage.tsx
export async function loader({ params, search, request, url }) {
	return { agent: request.headers.get("user-agent") ?? "unknown" };
}

export default function Usage({ loaderData }) {
	return <p>Rendered for {loaderData.agent}</p>;
}
```

- The loader gets `params`, `search` (the output of the route's `search` schema), `request`, and `url`.
- The loader runs on the server before the component. For a prerendered route, it runs at build time.
- Throw or return `redirect("/login")` from `@ngrok/ebi/server` to redirect.
- `useLoaderData()` from `@ngrok/ebi/client` reads the data in a client component below the route.

### Response headers and cookies

Return `data(value, init)` from `@ngrok/ebi/server` to set a status or response headers from a loader or an action. The page gets `value` as its loader data.

```tsx
import { data } from "@ngrok/ebi/server";

export async function loader({ request }) {
	const session = await refreshSession(request);
	return data(session.user, { headers: { "Set-Cookie": session.cookie } });
}
```

- Each `Set-Cookie` of each loader goes out: a layout's and its page's. For another header, the page's value wins over its layout's.
- A response that sets a cookie gets `Cache-Control: private, no-store`, so no cache keeps it for another visitor.
- The headers go on a document, on a resumed PPR shell, on a navigation payload, and on a redirect.
- `status` replaces a 200 only. An error page, a 404, and a redirect keep their own status.
- A prerendered route has no response at build time. A loader that sets headers there stops the build with `EBI_PRERENDER_HEADERS`. Set them only when the request needs them, such as when it has a session cookie.
- To stop with an error status, throw a `Response`, such as `notFound()`. A thrown `data()` is not a route error response.

A server component can also be `async` and await its data itself. Use a loader when a client component needs the data, or when `meta` needs it.

## Route queries in client routes

Write query options as plain objects, so the route table imports no React Query code:

```ts
// app/queries.ts
export const endpointQueries = {
	detail: (id: string) => ({
		queryKey: ["endpoints", id],
		queryFn: async ({ signal }) => (await fetch(`/api/endpoints/${id}`, { signal })).json(),
	}),
};
```

Declare the queries that the page mounts first with `prefetch`:

```ts
route("endpoint", "/endpoints/:endpointId", {
	client: () => import("./endpoint"),
	prefetch: ({ params, prefetch }) => {
		prefetch(endpointQueries.detail(params.endpointId));
	},
	prerender: true,
});
```

Then read them in the page with the TanStack Query hooks:

```tsx
// app/endpoint.tsx
import { useSuspenseQuery } from "@tanstack/react-query";

export default function Endpoint({ params }) {
	const { data } = useSuspenseQuery(endpointQueries.detail(params.endpointId));
	return <h1>{data.url}</h1>;
}
```

One declaration drives three things:

- **Intent prefetch:** a hover or focus on a link to the page starts the queries.
- **Navigation:** a click starts the queries at the same time as the route's code, not after it mounts.
- **Document load:** the server runs the queries and streams the results into the HTML. The browser makes no API request on the first load.

On a prerendered page, the server sends query data that JSON holds as JSON text, with no Flight render. Other data, such as a `Date`, a `Map`, or `undefined`, goes out as Flight data, which costs the server more for each request.

The router provides the `QueryClient`. Its default `staleTime` is 30 seconds.

### The app's own client

An app with its own client options, such as a retry policy or a `QueryCache` `onError` hook, names a module that makes the client:

```ts
// vite.config.ts
ebi({ routes: "./app/routes.ts", query: { client: "./app/query-client.ts" } });
```

```ts
// app/query-client.ts
import { QueryClient } from "@tanstack/react-query";

export default function createQueryClient(): QueryClient {
	return new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
}
```

- The router calls the function once in the browser and once for each server request. Two requests never share a client.
- The router uses the client as it is. The browser's intent prefetch and each page's hooks use it, so its `QueryCache` hooks see each query that they start.
- On a document load, the server calls each declared query's own `queryFn`, not the client. So each query that a route `prefetch` declares needs its own `queryFn`. A result in the time budget goes into the client with `setQueryData`, which runs no `QueryCache` `onSuccess`. A result that misses the budget resolves through the client, on the server and in the browser, which runs it.
- On the server, TanStack keeps a query's cache with no timer by default. A finite `gcTime` in the client's options keeps each request's cache in memory for that long. Set `gcTime` only in the browser, such as with `typeof window === "undefined" ? {} : { gcTime: 300_000 }`.
- Render no second `QueryClientProvider` in the app. A page under it reads the other client, and a prefetched query fetches again.
- Setting `client` turns Query on. A path that names no file stops the build with `EBI_QUERY_CLIENT`.
- **Set a `staleTime` above 0.** With TanStack's default of 0, a query that the server sent or that a hover prefetched is stale at once, so the page fetches it again on mount, and a prefetched navigation makes requests again. In dev, the browser console shows one warning when the client's default `staleTime` is 0. A query with its own `staleTime` is not affected.

## The query time budget

On a document load, the server waits `queryTimeoutMs` (default 300) for the route's queries. A query that settles in time is in the first HTML. A query that misses the budget streams later in the same response: the server renders the route when the query answers, and the browser takes the server's result. It does not start the request again.

- Each route waits for its own queries only. A layout whose queries answer in time is in the first HTML when its page's query is late.
- The route shows the nearest `Suspense` fallback until its late query answers. With no boundary above the route, the document waits for the query.
- No boundary can be above a root layout. So a root layout that declares `prefetch` holds the first byte of each document under it until its queries answer, past the budget too. Declare the queries in a layout under a boundary to send the document at once. The cost is the time of the query: in ebi's `layouts` fixture, a root layout whose query takes 150 ms sends the first byte of its document at 158 ms, and a document whose late query is under a boundary sends it at 6 ms.
- A late query fails when its request ends, and after 30 seconds.
- The component that reads a late query that fails decides what shows. `useSuspenseQuery` throws the error, so the route's error boundary shows, with a 500 when no byte of the document went out. `useQuery` with its default options does not throw: the document is a 200, the component renders as pending on the server, and the browser runs the query again. Options such as `throwOnError` and `retryOnMount: false` change that, as they do in the browser.
- When a layout and its page declare a query with the same key, the server sends one request for it.
- A `prefetch` can be `async`. The server waits for it before it reads the route's queries, so the wait adds to the time before the route renders.
- An error that a route's `prefetch` throws goes to the error boundary of that route.

Set a lower budget for a page whose first paint matters more than its data:

```ts
route("activity", "/activity", {
	client: () => import("./activity"),
	prefetch,
	queryTimeoutMs: 100,
});
```

## Dynamic holes

In a prerendered server route, `await dynamic()` marks the rest of a component as request-time. At build time, the nearest `Suspense` fallback goes into the static shell. Per request, the shell goes out at once and the hole streams in.

```tsx
import { Suspense } from "react";
import { dynamic, request } from "@ngrok/ebi/server";

async function Region() {
	await dynamic();
	return <p>Prices for {request().headers.get("x-region")}</p>;
}

export default function Pricing() {
	return (
		<Suspense fallback={<p>Loading prices</p>}>
			<Region />
		</Suspense>
	);
}
```

Call `request()` only after `await dynamic()`. `isPrerendering()` is `true` while the build renders a page.

A hole guards its own output only. To keep the pages under a layout from a visitor, check the session in the layout's `loader`: a check in a component, such as one around `<Outlet />`, refuses after the server started the queries of those pages, and the document can hold their data.

## An API next to the app

Serve an API from a resource route. See [Resource routes](./routing.md#resource-routes).
