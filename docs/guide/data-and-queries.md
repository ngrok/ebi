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

The router provides the `QueryClient`. Its default `staleTime` is 30 seconds.

## The query time budget

On a document load, the server waits `queryTimeoutMs` (default 300) for the route's queries. A query that settles in time is in the first HTML. A query that misses the budget streams later in the same response, and the browser takes the server's result. It does not start the request again.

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

## An API next to the app

`routes.ts` can export `api(request)`. The server calls it for each request under `/api/`, before it matches a page. Return `null` to let the request fall through.

```ts
export async function api(request: Request): Promise<Response | null> {
	const body = await lookup(new URL(request.url).pathname);
	return body === undefined ? null : Response.json(body);
}
```
