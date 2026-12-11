# Routing

The route table in `app/routes.ts` is the one source of the app's URLs. The Vite plugin reads it at build and in development, and the CLI reads it for `ebi routes`. `vite build`, `vite dev`, and `ebi routes` check the table. A table that breaks a rule, such as two routes with one id, fails with an error code.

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

A layout is a server route or a client route, as a page is. A client layout renders on the server for the document and in the browser after that, and it keeps its state while a navigation stays under it. An app whose layouts and pages are all client routes has no server component.

A client component inside a server route is a module with `"use client"` at the top, as in any RSC app. A client route needs no directive.

A built document preloads the module of each client route that renders, with the stylesheets that the module imports and the route's `prefetch` chunk. The browser then loads the layouts and the page of a document together, not one after the other.

A route module's default export is the page component. A server route's component gets `params`, `loaderData`, and `actionData`. A client route's component gets `params`.

`@ngrok/ebi` types a server route's module from the registered route table, with no code generation. Name a page's path pattern to type `params`, and `search` as the output of its `search` schema. A layout names no path: its `params` are any params and its `search` is the raw search params.

```tsx
// routes.ts: route("invoice", "/invoices/:invoiceId", { server: () => import("./invoice.tsx"), search })
import type { ActionArgs, LoaderArgs, RouteProps } from "@ngrok/ebi";

export async function loader({ params, search }: LoaderArgs<"/invoices/:invoiceId">) {
	return getInvoice(params.invoiceId, search.page);
}

export async function action({ formData }: ActionArgs<"/invoices/:invoiceId">) {
	return { paid: formData.get("paid") === "on" };
}

export default function Invoice({
	loaderData,
	actionData,
}: RouteProps<typeof import("./invoice.tsx"), "/invoices/:invoiceId">) {
	// `loaderData` is what `loader` returns, with `data()` unwrapped and a `Response` left out.
	// `actionData` is `undefined` until the action answers.
}
```

## Outlet context

A layout passes a value to its child route with `<Outlet context={value} />`. The child reads it with `useOutletContext()`. Each `Outlet` passes only its own context: a route under an `Outlet` with no `context` gets `undefined`, the root route gets `null`, and a route's error boundary gets the context of the outlet that renders the route.

```tsx
"use client";
import { useState } from "react";
import { Outlet, useOutletContext } from "@ngrok/ebi/client";

type EndpointContext = { endpoint: Endpoint; tab: string; setTab: (tab: string) => void };

export function EndpointFrame({ endpoint }: { endpoint: Endpoint }) {
	const [tab, setTab] = useState("overview");
	return <Outlet context={{ endpoint, tab, setTab } satisfies EndpointContext} />;
}

// The child route:
export default function EndpointTraffic() {
	const { endpoint, setTab } = useOutletContext<EndpointContext>();
	// ...
}
```

A context with state or functions comes from a client component of the layout, as above. A server layout can pass only values that a server component can send to a client component, such as plain objects, strings, and dates; React's error names the value that it cannot send. `useOutlet()` returns the child route's element, or `null` on a page with no child route and in an error boundary.

## Links and navigation

A link is a plain `<a href>`. The router enhances it from a document listener, so a server component renders links with no client code.

- Hover or focus on a link for 65 ms prefetches the next page's segments and its route queries. The click then renders from the cache, with no request.
- A page whose loader is costly for each hover, such as a report, opts out with `route("report", "/report", { server: () => import("./report.tsx"), intent: false })`. Hover, focus, and touch then fetch nothing for it except a client route's module, and the click loads the page as usual. `usePrefetch()` still prefetches it.
- `NavLink` from `@ngrok/ebi/client` adds `aria-current="page"` to the active link.
- `useNavigate()` navigates from code. `usePrefetch()` prefetches a path, as hover does. The router keeps one prefetched page, so a new prefetch replaces the one before it.
- `useParams()`, `useSearch()`, `useLocation()`, `useSearchParams()`, and `useNavigation()` read the router state in a client component.
- `useNavigation()` changes at once on a submit, and on a click that waits for the server. A component that reads it and also renders a Suspense boundary that has not hydrated renders that boundary again in the browser, as React does for each urgent update, and its typed input is lost. Read `useNavigation()` in a sibling or a child of the boundary, not in its owner.
- An island that hydrates after a navigation shows the document's first page, then moves to the current page. If an island inside it has not hydrated when it moves, React renders that inner island again in the browser, and its typed input is lost.
- A navigation opens the next page at the top, or at the element of its fragment, such as `/pricing#plans`. Back and forward restore the offset of each page, also when the router fetches the page again. You add no component for it.
- `<Link preventScrollReset>` and `navigate(to, { preventScrollReset: true })` keep the offset instead, such as for a tab or a filter that changes the URL of the page on screen. A fragment that the next page shows still wins, as in React Router, and a redirect keeps the offset too. Back and forward still restore each page's own offset.
- A screen reader hears each new page, as after a document load. When a navigation commits a new pathname, also on back and forward, the router writes the page's `<title>` into a hidden live region, after the new title is in the head. A page with no title gives its first `<h1>`, then its pathname. A change of only the search or the fragment reads out nothing. A redirect reads out its target, and a navigation that a blocker stops or that loads the document reads out nothing. The router adds the empty region after the page hydrates, because Chrome with NVDA and Safari with VoiceOver skip the text of a region that comes into the page with its text. The server HTML and the first paint have no extra node.
- A navigation that opens the page at the top also moves the focus to the top, so the next Tab goes to the first stop of the page, such as mantle's `SkipToMainLink`. `preventScrollReset` keeps the focus with the offset, so the caret stays in a search box that writes the URL, if the box stays mounted. A page that renders again for each query, such as a server page with a `search` schema, mounts a new box: keep the box in a layout or a client component above the page. Back and forward, and a fragment, leave the focus where it is. You add no component and no option for it.
- `useBlocker(shouldBlock)` stops a link, `navigate()`, and back or forward away from the page, such as with an unsaved form, as in React Router. The page shows its own prompt from `blocker.state === "blocked"`, then calls `blocker.proceed()` or `blocker.reset()`. It stops a form submit that leaves the page too, before its POST. A navigation that a blocker stops makes no request. A fetcher submit and its redirect, a document load, a resource route, a redirect that the router follows, and a move to a fragment on the same page are not blocked. A submit to the page on screen is a `REPLACE`, as in React Router. Back and forward are blocked in browsers with the Navigation API: Chrome and Edge 102+, Firefox 147+, and Safari 26.2+. In a browser without it, back and forward go through unblocked, with no error, and links, `navigate()`, and submits are still blocked. After a blocked one, history goes back to the page on screen, and a navigation that was still loading ends, so the draft stays. The predicate gets React Router's `currentLocation`, `nextLocation`, and `historyAction`. `currentLocation` includes the fragment on screen. If more than one blocker is mounted, only the last one blocks, as in React Router. Unlike React Router, the state never becomes `proceeding`: `proceed()` goes from `blocked` to `unblocked` and starts the navigation. A `proceed` or `reset` from an older prompt does nothing.
- `Link` and `href` build typed URLs. See [Typed links and search params](#typed-links-and-search-params).

## Typed links and search params

Register the route table once. TypeScript then checks each link, param, and search param against it, with no code generation.

```ts
// app/routes.ts
import { layout, route } from "@ngrok/ebi";
import { z } from "zod";

const routes = [
	layout("root", { server: () => import("./root") }, [
		route("endpoints", "/endpoints", {
			client: () => import("./endpoints"),
			search: z.object({ region: z.string().optional() }),
		}),
		route("endpoint", "/endpoints/:endpointId", { client: () => import("./endpoint") }),
	]),
] as const;
export default routes;

declare module "@ngrok/ebi" {
	interface Register {
		routes: typeof routes;
	}
}
```

Link with the path pattern, not a built string:

```tsx
import { href } from "@ngrok/ebi";
import { Link, useParams, useSearch } from "@ngrok/ebi/client";

<Link to="/endpoints/:endpointId" params={{ endpointId: "ep_1" }}>
	Open
</Link>;
<Link to="/endpoints" search={{ region: "eu" }}>
	EU endpoints
</Link>;
href("/endpoints/:endpointId", { params: { endpointId: "ep_1" } }); // "/endpoints/ep_1"

const { endpointId } = useParams<"/endpoints/:endpointId">();
const { region } = useSearch<"/endpoints">();
```

- A path that no page has, a missing or misspelled param, and a search param of the wrong type fail the type check. At run time, a missing param throws `EBI_HREF_PARAM_MISSING`.
- `Link` renders a plain `<a>`, so a server component can render it.
- `search` takes any [Standard Schema](https://standardschema.dev), such as zod, valibot, or arktype. `prefetch`, `loader`, and `useSearch` get its output. A URL that does not match the schema throws `EBI_SEARCH_INVALID`, so give each param a default or make it optional. A schema must validate at once (`EBI_SEARCH_ASYNC`).
- A page with a `search` schema caches one payload for each query string. So does a server page that is not prerendered, because its `loader` gets the URL: a navigation that changes only the query runs the loader again.
- A prerendered page and a client page ignore the query, so a filter change does not reload them. A client page reads the query in the browser with `useSearch`. A partial prerender has one shell for each path, so its dynamic holes must not read the query.
- With no `Register`, `href` and `Link` take any string.

## Head tags

A server route or layout exports `meta`. It returns the page's title and its head tags, and gets the route's `loaderData`, `params`, and `url`. A client route or layout has no `meta`: render a `<title>` or a `<meta>` in its component, and React moves it into the head. No deeper route replaces such a tag, so render the title in one route of a page.

```tsx
// app/endpoint.tsx
export function meta({ loaderData }) {
	return [
		{ title: `${loaderData.name} · Endpoints` },
		{ name: "description", content: loaderData.description },
		{ property: "og:title", content: loaderData.name },
		{ tagName: "link", rel: "canonical", href: `https://example.com/endpoints/${loaderData.id}` },
		{ "script:ld+json": { "@context": "https://schema.org", "@type": "WebPage" } },
	];
}
```

- Tags have keys: the title, a `<meta>` by its `name`, `property`, or `httpEquiv`, and the canonical link. The deepest route that sets a key wins, so a page's title replaces its layout's. A tag that no deeper route sets stays, such as a layout's description.
- One route can set a key more than once, such as one `og:image` for each image, but has one title and one canonical link: the last. Other links, such as `alternate`, and `itemProp` tags add up. An `itemProp` tag renders in place, in its microdata scope.
- The server renders the tags, so they are in the HTML with no JavaScript. After a navigation, the head holds the tags of the new page only.
- A layout stays on screen across a navigation, and so do its tags. Put a tag that depends on the URL, such as a canonical link, in the page's `meta`.
- A JSON-LD entry renders as a script in the page, where it does not leave the page with its route.
- A PPR shell holds no title, `<meta>`, or link of `meta` but a stylesheet link. Each request writes its own into the `<head>` of the shell, so a prerendered page can set a `robots` tag for one search param, and a prerendered route with params can put a param or the pathname in a tag, such as a canonical link.
- A stylesheet link, a link with no `href`, an `itemProp` tag, and a JSON-LD entry render in the page, so a PPR shell holds those of the build. When `meta` returns others for a request, the server renders the whole page and sends no shell. A tag whose value is an object, such as a `URLSearchParams`, also gives the request a whole render. A param in one of them stops the build with `EBI_PRERENDER_PARAMS_LOADER`.
- A title, `<meta>`, or link that React refuses to render, such as a `<meta>` with text as its `style`, is a server error for the request. For a prerendered page whose PPR shell has a place for the document's tags, it stops the build with `EBI_META_TAG`, which names the route and the keys of the tag. A tag that renders in the page, such as an `itemProp` tag, stops the build with React's error.
- Do not put a `<title>` in a server root layout's JSX. Return it from the root's `meta`, so a page can replace it.

### Tags of an error page

`meta` also runs for a route whose `loader` or `action` failed, as in React Router. It gets `error`, which is what `useRouteError()` returns in the `ErrorBoundary`, and `loaderData` is `undefined`. Check `error` before you read `loaderData`.

```tsx
// app/endpoint.tsx
import { isRouteErrorResponse } from "@ngrok/ebi/client";

export function meta({ loaderData, error }) {
	if (error != null) {
		const missing = isRouteErrorResponse(error) && error.status === 404;
		return [{ title: missing ? "Endpoint not found" : "Something went wrong" }];
	}
	return [{ title: `${loaderData.name} · Endpoints` }];
}
```

- The tags of the failed route are the tags of the error page. They replace a layout's tags by key, as a page's tags do, so the error page has one title. Set the title here, not as a `<title>` in the `ErrorBoundary`.
- When no route matches the URL, the outer layout's `meta` runs two times. The first run has no `error`, as for each page, and the layout keeps its tags. The second run has the 404 as `error` and the layout's own `loaderData`, and its tags are the tags of the 404 page.
- The route whose `ErrorBoundary` renders, and each route under it, sets no other tags. The layouts above it keep theirs.
- On an error page, `meta` sets only the tags of the document, such as the title, a `<meta>`, and the canonical link. A stylesheet link, an `itemProp` tag, and a JSON-LD entry do not render, because the route's component does not.
- A `meta` that throws on an error page sets no tags. The layouts' tags stay, and `handleError` gets the error.
- A component that throws does not run `meta` again, so its route sets no tags.
- An error after the first byte cannot change the head. So a `dynamic` route, which sets no tags of the document, runs no `meta` for its error: when its loader fails after the PPR shell went out, the page keeps the tags of the shell.

## Response headers

A server route or layout exports `headers`, as in React Router. It returns the headers of the page's document, such as a font preload or a cache policy.

```tsx
// app/root.tsx
export function headers() {
	return { link: "</fonts/inter.woff2>; rel=preload; as=font; crossorigin" };
}
```

```tsx
// app/endpoint.tsx
import type { HeadersArgs } from "@ngrok/ebi";

export function headers({ parentHeaders, loaderHeaders }: HeadersArgs) {
	const headers = new Headers(parentHeaders);
	headers.set("cache-control", loaderHeaders.get("cache-control") ?? "no-cache");
	return headers;
}
```

- `headers` gets `loaderHeaders` (what this route's loader set with `data()`), `parentHeaders` (the result of the nearest parent's `headers`), `actionHeaders` (the page's action, for the page route), and `errorHeaders` (the headers of a `Response` that a loader or the action threw, for the route whose `ErrorBoundary` renders it). Each is empty when it does not apply.
- On an error page, the walk stops at the route whose `ErrorBoundary` renders the error, as in React Router. The routes below it do not render, so their `headers` do not apply. A client page's error, such as invalid search params, stops it too. The build reads which names the client module exports; when it cannot, such as for an alias path, it prints a notice, and the walk goes past that page.
- The deepest route that exports `headers` wins. To keep a layout's headers, return `parentHeaders` with your own. A layout's `Set-Cookie` stays either way. `headers` can also be a record of headers, as in React Router.
- A request's `Set-Cookie` always goes out, also when `headers` does not return it, and the document is then `private, no-store`.
- `headers` sets the document's headers only. A navigation payload and a redirect keep their own.
- The answer to a navigation or a submit is `text/x-component` when it holds a rendered segment, or a value that JSON does not hold, such as a `Date`. An answer with neither, such as a redirect, is `application/vnd.ebi+json` when the request's `accept` names that type, as the router's requests do. Both have `Vary: Accept`. A `Response` that an action returns keeps its own type. App-server middleware that reads the `content-type` of an answer must take both.
- A static prerendered page gets its headers once, at build time, with empty `loaderHeaders`. On `@ngrok/app-server`, the build writes them to `.app-server.json`, and the server and the Vercel output serve the file with them. A `Set-Cookie` at build time stops the build with `EBI_PRERENDER_SET_COOKIE`, because each visitor gets the same file. A PPR page and a dynamic page run `headers` on each request.
- A client route has no `headers`. Its document gets the headers of the nearest server route's `headers`, or set them in app-server middleware.

## Errors and not-found pages

A route module can export an `ErrorBoundary`: a `"use client"` component that renders in place of the route when its loader or component throws, or when a child with no boundary of its own throws.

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
	return (await getEndpoint(params.endpointId)) ?? notFound();
}
```

- `notFound()` sends a 404. A thrown `Response` sends its own status. A `search` schema that rejects the query sends a 400 with the issues in `error.data`. Each other error sends a 500, with the message hidden in production.
- A URL that matches no route sends a 404 and renders the outer layout's `ErrorBoundary`. With no boundary, ebi renders its own error page. The outer layout's `meta` gets the 404 as `error`: see [Tags of an error page](#tags-of-an-error-page).
- The server renders the boundary and sends the status, so error pages work with no JavaScript.
- A root layout's boundary renders in place of the layout, so it must render `<html>` too.
- A prerendered page whose loader fails stops the build with `EBI_PRERENDER_ROUTE_ERROR`, so a CDN never serves an error page as a 200. A failure that is an `EbiError`, such as `EBI_SEARCH_INVALID` from the `search` schema of a server page with a loader, stops the build with its own code.

### Report server errors

The routes file can export `handleError`. It gets each server error that ebi catches: a loader, an action, a resource route, or a component that throws, also in a PPR hole after the first byte. It does not get a thrown `Response`, such as a redirect or `notFound()`. With no `handleError`, ebi logs each error.

```ts
// app/routes.ts
import type { HandleError } from "@ngrok/ebi";
import { captureException } from "./tracker.server";

export const handleError: HandleError = (error, { request, routeId, digest }) => {
	captureException(error, { url: request.url, routeId, digest });
};
```

- `digest` is the id that `useRouteError()` returns in the browser as `error.digest`, so a user's report finds the server's.
- Each error goes to `handleError` once for each request. The hook can be async. If it throws or rejects, ebi logs both errors, and the response does not change.
- The ssr and client builds drop `handleError`, with each import and private function that only it reads, so a tracker's server SDK does not reach the browser. Declare it as `export function handleError` or `export const handleError = ...`. Another form, such as `export { handleError }`, a re-export, a destructured binding, or `export *` in the routes file, stops the build with `EBI_HANDLE_ERROR_FORM`.
- On `@ngrok/app-server`, each error also goes to the request's `frameworkErrors`. app-server's `errors()` sink reports it with `source: "framework"` only when the response is a 5xx, and only when the error comes before the response starts. A navigation payload that carries an error, or a PPR hole that fails after the shell goes out, answers 200, so only `handleError` gets that error.
- In production, an error that ebi does not catch, such as one in a resource route, goes to `handleError` and then to the host. app-server's sink reports it as a host error, not with `source: "framework"`. An app that reports from both places gets that error twice, so report host errors from one of them.
- A prerender error does not go to `handleError`. It stops the build, and the build log shows it.

## Resource routes

A resource route answers with a `Response` and renders nothing: a feed, a sitemap, a token endpoint, or an API proxy. `resource()` takes an id, a path, and a server module.

```ts
import { resource } from "@ngrok/ebi";

export default [
	resource("sitemap", "/sitemap.xml", {
		server: () => import("./app/sitemap.ts"),
		prerender: true,
	}),
	resource("rpx", "/_api/rpx/:service/:method", { server: () => import("./app/rpx.ts") }),
	layout("root", { server: () => import("./app/root.tsx") }, [
		// ...
	]),
];
```

The module exports `loader` for GET and HEAD, and `action` for every other method. Each gets `{ params, request, url }` and returns a `Response`, which goes to the client as is. The server does not read the body, so an action can stream it. A thrown `Response` goes out too. HEAD gets the loader's status and headers with no body. A method with no handler gets 405.

```ts
export async function action({ request, params }) {
	return fetch(`${upstream}/${params.service}/${params.method}`, {
		method: "POST",
		body: request.body,
		duplex: "half",
	});
}
```

- A resource is a leaf, like a page. The first route in the table that matches a URL answers it. A page and a resource at the same path fail the build with `EBI_RESOURCE_PAGE_CONFLICT`.
- A resource can sit inside a layout. The layout gives it nothing but its place in the table.
- The router loads a link to a resource as a document, and does not prefetch it.
- A request to a resource's `action` that has an `Origin` header must come from the app's origin or a host in `allowedActionOrigins`, or it gets a 403 with `EBI_ACTION_ORIGIN`, as a page action does. A request with no `Origin`, such as a webhook from a server, reaches the action, which checks its own auth. See [Cross-site requests](./actions-and-forms.md#cross-site-requests).
- With `prerender: true`, the build writes the GET body to the client build at the route's path, and the host serves it as a file. A resource with a param or a splat has no file: the server answers each request.

### Sitemaps

`sitemap()` from `@ngrok/ebi/server` is a resource loader that writes `sitemap.xml` from the route table. With `prerender: true` on its route, the build writes the file, and serving it calls no function. It adds no bytes to the browser.

```ts
// app/sitemap.ts
import { href } from "@ngrok/ebi";
import { sitemap } from "@ngrok/ebi/server";

export const loader = sitemap({
	origin: "https://ngrok.com",
	exclude: ["/legal/draft"],
	entries: async () =>
		(await posts()).map((post) => ({
			path: href("/blog/:slug", { params: { slug: post.slug } }),
			lastmod: post.date,
		})),
});
```

- The list starts with each page that has `prerender: true` and no params. A prerender has no session, so the list has no page that needs one. A prerendered page can still differ for each visitor, such as a price for the visitor's region, and a host can guard one, such as with app-server's `beforeStatic`: put each page that a search engine must not list in `exclude`.
- `entries` adds the rest, such as each page of a route with params, or a page that renders on each request. `exclude` takes paths out of both.
- A prerendered sitemap leaves out each prerendered page that came out with `noindex`, from the deepest `robots` tag of its `meta` or an `X-Robots-Tag` header of its `headers`. The build renders the pages before it writes the sitemap, so it reads what each page rendered. A sitemap with no `prerender` renders on each request and has no such record: leave a `noindex` page out with `exclude`.
- `lastmod` is a `Date`, or a date such as `2026-12-05`, or a date-time with seconds and a zone such as `2026-12-05T10:00:00Z`, in the years 0001 to 9999. That is a narrower set than the sitemap schema takes: ebi refuses a date with a zone (`2026-12-05Z`), the time `24:00:00`, and a year with a sign or more than four digits.
- The sitemap percent-encodes each path, such as `/café` to `/caf%C3%A9`, `/50%-off` to `/50%25-off`, and `?tag[]=a` to `?tag%5B%5D=a`, then escapes it for XML. It lists a URL once, also when two spellings give the same URL after that encoding, such as `/café` and `/caf%C3%A9`, and sends `application/xml`. It keeps an escape as the app spelled it, and each character of the path that the URL parser keeps, such as the `[` of `/series/[v2]`, because the router matches a static path by its spelling. `exclude` takes out each spelling of a URL, such as `/caf%c3%a9` for `/café` and `/%7Eana` for `/~ana`.
- The sitemap checks its input each time its loader runs, with an error code for an `origin` that is not absolute (`EBI_SITEMAP_ORIGIN`), a path with no leading `/`, with a control character, or whose URL has more than 2,048 characters (`EBI_SITEMAP_PATH`), a `lastmod` that is not a real date (`EBI_SITEMAP_LASTMOD`), a file with more than 50,000 URLs or more than 50 MiB (`EBI_SITEMAP_LIMIT`), or a file with no URL (`EBI_SITEMAP_EMPTY`). On a route with `prerender: true` and no params, that is at build time, so a bad entry stops the build. A sitemap with no `prerender` answers each request, and bad data gives that request a 500.

A site with more than 50,000 URLs, or with a sitemap for each app, lists its sitemaps with `sitemapIndex()`. An index has the same limits, so a site with more than 50,000 sitemaps needs more than one index, each on its own `Sitemap:` line of `robots.txt`:

```ts
export const loader = sitemapIndex({
	origin: "https://ngrok.com",
	sitemaps: ["/sitemap-blog.xml", "/sitemap-docs.xml"],
});
```

Serve each sitemap at the root of the site, as in `/sitemap-docs.xml`. A sitemap at `/docs/sitemap.xml` may list only URLs under `/docs/`, and `sitemap()` starts each list with every prerendered page, so such a sitemap must `exclude` the pages outside `/docs/`.

A `robots.txt` needs no helper: it is a resource loader that returns `new Response("User-agent: *\nSitemap: https://ngrok.com/sitemap.xml\n")`.

## Prerendering

`prerender: true` renders the page at build time.

- A page with no params and no dynamic hole becomes a static HTML file and a static segment file. A CDN serves both.
- A page with a [dynamic hole](./data-and-queries.md#dynamic-holes) gets a partial prerender (PPR) shell. A request sends the shell at once and streams only the holes.
- A page with params or a splat gets a shell only when it has a dynamic hole. With no hole, the server renders the page on each request.

A page that is not prerendered also streams. The server sends the page up to its first `Suspense` fallback at once, then each boundary when it settles. Two kinds of request wait for the whole page instead, because only JavaScript shows a streamed boundary:

- A document `POST`: a form that submits with no JavaScript.
- A crawler, as `isbot` reads the `User-Agent`.

A component that throws in a streamed boundary after the first byte cannot change the status. The response keeps its status, and the browser renders the route's `ErrorBoundary` in place of the boundary.

A prerendered route with params, or with a splat, cannot read its params in a `loader`, or put one into the static part of its shell, because one shell serves each URL. Each stops the build with `EBI_PRERENDER_PARAMS_LOADER`. Read them only in a dynamic hole: after `await dynamic()` in a server component, or in a client route that declares `prefetch`, which the build leaves open.

The URL of a prerender has a made-up origin, because the build has no visitor. A prerendered route that puts the origin of its `url` or its `request` into static output, such as a canonical link from `url.href`, stops the build with `EBI_PRERENDER_ORIGIN`. Make an absolute URL from the site's origin in the app's configuration, such as an environment value.

A prerender runs loaders at build time, with the values of the app's `.env` files in `process.env`, as React Router loads them. A value that the build's environment sets wins. The page keeps the build's values, so a shell that you build once and promote from stage to production carries stage's values. When a prerender reads a `.env` value, in a route module, a loader, a component, `meta`, `headers`, or a resource, the build prints a notice that names the route and the keys. It is not an error, because a site can mean it, such as for its canonical origin. Otherwise:

- Read public config, such as an analytics key, from `import.meta.env`. Vite puts it into the build on purpose.
- Read per-deploy or per-request config in a [dynamic hole](./data-and-queries.md#dynamic-holes), or in a route or layout with `dynamic: true`. Both render on each request.

## Inspect the table

```sh
ebi routes            # each route, with its kind and flags
ebi routes --json     # the manifest, for scripts and agents
ebi match /endpoints/ep_1   # the segments that render a URL
```
