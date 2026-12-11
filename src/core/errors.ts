// The error catalog. Each error has a stable code, a cause, and a fix, so a person or an agent can act
// on it with no search. `ebi explain <code>` prints an entry, and each thrown `EbiError` carries one.

/** Each code, with its cause and its fix. A code never changes its meaning; a removed code stays reserved. */
export const errors = {
	EBI_ROUTE_DUPLICATE_ID: {
		cause: "Two routes in `routes.ts` have the same id.",
		fix: "Give each route a unique id. The id is the cache key of its segment.",
	},
	EBI_ROUTE_NO_MODULE: {
		cause: "A route has neither `server` nor `client`.",
		fix: "Add `server: () => import(...)` for a server route or `client: () => import(...)` for a client route. A layout takes one of the two, as a page does.",
	},
	EBI_ROUTE_BOTH_MODULES: {
		cause: "A route has both `server` and `client`.",
		fix: 'Choose one. Put client components inside a server route with a `"use client"` module instead.',
	},
	EBI_PRERENDER_PARAMS_LOADER: {
		cause:
			"A prerendered route with params, or with a splat, reads a param at build time: in its loader, or in the static part of its shell.",
		fix: "Read params only in a dynamic hole, so the shell stays the same for each URL: after `await dynamic()` in a server component, or in a client route that declares `prefetch`, which the build leaves open. Or remove `prerender: true` from the route.",
	},
	EBI_ROUTE_RESERVED: {
		cause:
			"A route's path has the segment `_ebi`. The client router loads a page's data at the page's path with `/_ebi` at the end, so the route could never answer.",
		fix: "Give the route another path.",
	},
	EBI_PUBLIC_RESERVED: {
		cause:
			"A file in the client build, such as one from `public/`, is named `_ebi` or `_ebi.html`. A static file is served before ebi, so it would answer the data request of a page.",
		fix: "Rename the file or its directory.",
	},
	EBI_SEARCH_RESERVED: {
		cause:
			"A page's URL has the search param `_ebi_key`. The client router names the segments it needs with that param.",
		fix: "Use another name for the search param.",
	},
	EBI_ROUTE_IMPORT_FORM: {
		cause:
			"A route's `server` or `client` is not `() => import(\"./file\")` in the routes file, so the build cannot keep that module out of the other side's bundle.",
		fix: 'Write each `server` and `client` in the routes file as `() => import("./file.tsx")`, in the options object of `route()`, `layout()`, or `resource()`. Do not pass them in a variable, a spread, a wrapper function, or a block body. Name the routes file itself in `ebi({ routes })`, with its own extension, such as `./app/routes.ts`.',
	},
	EBI_PREFETCH_CLOSURE: {
		cause:
			"A route's `prefetch` in the routes file reads a local name that is not an import, such as a module-level `const`, or a parameter of an enclosing function. The client build moves each `prefetch` into its own chunk, and it can take only imports with it: a copy of another name would not be the same value.",
		fix: "Move the code or the value that `prefetch` reads into another module, and import it in the routes file.",
	},
	EBI_HANDLE_ERROR_FORM: {
		cause:
			"The routes file exports `handleError` in a form that the build cannot remove from the browser bundle, such as an export list, a re-export, `export *`, a destructured binding, or an assignment after the declaration.",
		fix: "Declare it in the routes file as `export function handleError(error, info) { ... }` or `export const handleError: HandleError = (error, info) => { ... };`, and read it nowhere else in the file.",
	},
	EBI_RESOURCE_CLIENT: {
		cause: "A resource route has a `client` module.",
		fix: "Give it `server: () => import(...)`. A resource route answers on the server with a `Response`.",
	},
	EBI_RESOURCE_PAGE_CONFLICT: {
		cause: "A page and a resource route have the same path, so one of them can never answer.",
		fix: "Give one of them another path, or remove one.",
	},
	EBI_RESOURCE_NOT_RESPONSE: {
		cause: "A resource route's `loader` or `action` returned a value that is not a `Response`.",
		fix: "Return a `Response`, such as `Response.json(value)` or `new Response(body, { headers })`.",
	},
	EBI_ACTION_MISSING: {
		cause: "A POST reached a route with no `action` export.",
		fix: "Export `action` from the route module, or point the form at a route that has one.",
	},
	EBI_CLIENT_MODULE_MISSING: {
		cause: "The router tried to load the client module of a route that has none.",
		fix: "Give the route `client: () => import(...)`, or check that the route id in the payload matches `routes.ts`.",
	},
	EBI_NOT_A_COMPONENT: {
		cause: "A route module's default export is not a React component.",
		fix: "Export the page component as the module's default export.",
	},
	EBI_NO_ROUTER: {
		cause: "A router hook ran outside the ebi router.",
		fix: "Call router hooks only in components that render inside a route. The ebi entries render the router for you.",
	},
	EBI_FETCHER_LOAD_TARGET: {
		cause:
			"`fetcher.load()` got a URL that is not a resource route of this app, such as a page route or another origin.",
		fix: "Load a `resource()` route whose loader returns `Response.json(...)`. A page's data reaches the browser as rendered segments, not as JSON.",
	},
	EBI_SUBMIT_UNSUPPORTED: {
		cause:
			"`useSubmit()` got a method other than GET and POST, an `encType` that is not a form's, JSON, or text, or a JSON or text body for a GET or for a URL that the router does not render, such as a resource route.",
		fix: 'Use `method: "post"`. Send a JSON body to a page route, whose action reads `await request.json()`. Send one to a `resource()` route with `fetch()`.',
	},
	EBI_APP_SERVER_MODULE: {
		cause: "The app-server adapter got a server module with no `fetch` handler.",
		fix: "Add the `ebi` Vite plugin before `appServer({ framework: ebiAdapter() })`. The plugin serves `virtual:ebi/app-server`.",
	},
	EBI_HREF_PARAM_MISSING: {
		cause: "`href()` got no value for a param of the path pattern.",
		fix: 'Pass each param of the pattern in `params`, such as `href("/endpoints/:id", { params: { id } })`.',
	},
	EBI_SEARCH_ASYNC: {
		cause: "A route's `search` schema validates asynchronously.",
		fix: "Use a schema that validates at once. The router reads search params on each render, so it cannot wait.",
	},
	EBI_SEARCH_INVALID: {
		cause: "The URL's search params do not match the route's `search` schema.",
		fix: "Give each search param a default in the schema, or link with `href()`, which checks the params against the schema.",
	},
	EBI_ASSETS_DIR: {
		cause:
			"`build.assetsDir` is `rsc` or a directory in it, where ebi puts the rsc build of the server.",
		fix: "Use another `build.assetsDir`, such as the default `assets`.",
	},
	EBI_ACTION_ORIGIN_ENTRY: {
		cause: "An entry of `allowedActionOrigins` is not a host.",
		fix: 'Give a host with an optional port, with no scheme or path, such as `"example.com"`, `"example.com:8443"`, or `"*.previews.example.com"`.',
	},
	EBI_ACTION_ORIGIN: {
		cause: "A POST to an action came with no `Origin`, or from an origin that is not the app's.",
		fix: 'Submit the form from a page of the app. Behind a proxy that changes the host, add the public host to `ebi({ allowedActionOrigins })`, such as `["example.com", "*.previews.example.com"]`.',
	},
	EBI_REQUEST_AT_BUILD: {
		cause: "A server component called `request()` while the build prerendered its page.",
		fix: "In a loader, use the path and the search params of its `url` argument. Read the session in a component after `await dynamic()`, in a `<Suspense>` hole that each request renders. Or do not prerender the route.",
	},
	EBI_NOT_FOUND: {
		cause: "No route matches the URL.",
		fix: "Add a route for the path to `routes.ts`, or link to a path that has one. `ebi routes` lists every pattern.",
	},
	EBI_CLI_NO_LAYOUT: {
		cause: "`ebi add route` found no place in `routes.ts` for the new route.",
		fix: "Pass `--parent <id>` with the id of a layout in `routes.ts`, or make the file `export default [...]`. `ebi routes` lists each layout.",
	},
	EBI_CLI_ROUTES_PARSE: {
		cause: "`ebi add route` could not parse `routes.ts`.",
		fix: "Fix the syntax error in `routes.ts`, then run the command again.",
	},
	EBI_CLI_INVALID_ROUTE: {
		cause:
			"`ebi add route` got an id that is not a plain name, or a path that does not start with `/`.",
		fix: "Pass an id of letters, digits, `-`, `_`, and inner `.`, such as `docs-page` or `404`, and an absolute path such as `/endpoints/:endpointId`.",
	},
	EBI_CLI_MODULE_EXISTS: {
		cause: "`ebi add route` would overwrite a file that exists.",
		fix: "Pass `--module <path>` with a new file, or choose another route id.",
	},
	EBI_QUERY_OFF: {
		cause:
			"App code uses TanStack Query, but ebi built the app with Query off. Query is on only when a route declares `prefetch`, or with `query: true`.",
		fix: "Declare the page's queries with the route's `prefetch`, or pass `query: true` to the `ebi()` Vite plugin. With `query: false`, remove each route `prefetch`. Install `@tanstack/react-query` if the app does not have it.",
	},
	EBI_QUERY_CLIENT: {
		cause: "The `client` path in `ebi({ query: { client } })` names no file.",
		fix: 'Give a path from the Vite root to a module whose default export makes a `QueryClient`, such as `"./app/query-client.ts"`.',
	},
	EBI_COMPILER_IN_RSC: {
		cause:
			"The React Compiler compiled a module for the server components environment. A server component renders once, so the memo cache gains nothing, and React 19's `react/compiler-runtime` reads client internals that the server components build does not have.",
		fix: 'Skip the `rsc` environment in the compiler plugin, as with `applyToEnvironment: (env) => env.name !== "rsc"`. If the plugin has its own `applyToEnvironment`, such as `@rolldown/plugin-babel`, keep it: return `env.name !== "rsc" && own(env)`. Each `"use client"` module still compiles for the browser and the server render.',
	},
	EBI_ERROR_BOUNDARY_NOT_CLIENT: {
		cause: "A server route exports an `ErrorBoundary` that is not a client component.",
		fix: 'Move the `ErrorBoundary` into a module that starts with `"use client"`, and export it again from the route module: `export { ErrorBoundary } from "./error-boundary"`.',
	},
	EBI_FALLBACK_NOT_CLIENT: {
		cause:
			'A server route or layout exports a `HydrateFallback` that is not from a `"use client"` module.',
		fix: "Move the `HydrateFallback` into a module that starts with `\"use client\"` and export it again from the route module. A `dynamic` route's PPR shell renders it in the browser's tree.",
	},
	EBI_DYNAMIC_CLIENT_ROUTE: {
		cause:
			"A client route or layout has `dynamic: true`. A client route has no loader for a request to wait for, and the browser renders it.",
		fix: "Remove `dynamic: true`, or give the route a server module with the loader that reads the request.",
	},
	EBI_DYNAMIC_SCAN: {
		cause:
			"A route has `dynamic: true`, but the `ebi()` Vite plugin did not find `dynamic: true` in the route table's files, so the client build has no code for holes.",
		fix: "Write `dynamic: true` in the routes file or a file that it imports with a relative path, not in a file that an alias or a package names.",
	},
	EBI_HOLE_DATA_ABOVE: {
		cause:
			"A component above a `dynamic` route read that route's loader data with `useRouteLoaderData()` or `useMatches()`. The PPR shell renders above the hole at build time, with no such data, so the read gives `undefined`.",
		fix: "Read the data in a route inside the `dynamic` route, or return the value from a loader that is not `dynamic` if it is the same for each visitor.",
	},
	EBI_DYNAMIC_DOCUMENT_TAGS: {
		cause:
			"The `meta` of a `dynamic` route returned a document tag, such as a title, a `robots` tag, or a canonical link. On a PPR page the shell's head goes out before that `meta` runs, so a visitor with no JavaScript gets the build's tags.",
		fix: "Return the document tags from the `meta` of a segment that is not `dynamic`. A `dynamic` route's `meta` can still return a stylesheet link or an `itemProp` tag.",
	},
	EBI_DYNAMIC_RENDER_RESPONSE: {
		cause:
			"The component of a `dynamic` layout threw a `Response` when it rendered, such as with `notFound()` or `redirect()`. The server starts the queries of the routes under the layout before the component renders, so the document can hold their data for a visitor that the component refuses.",
		fix: "Throw the `Response` in the layout's `loader`. When a loader refuses the visitor, the document holds no query data of the layout or of a route under it.",
	},
	EBI_DYNAMIC_HEADERS: {
		cause:
			"The loader of a `dynamic` route set a status or a header with `data()`, or redirected with a cookie. On a PPR page it runs after the shell went out with its status and headers, so a navigation refuses them too.",
		fix: "Set the cookie or the status before the shell: in an app-server `beforeStatic` plugin, such as the one that checks the session. Or remove `dynamic: true` from the route.",
	},
	EBI_REDIRECT_SCHEME: {
		cause:
			"The loader of a `dynamic` route redirected to a URL whose scheme is not `http:` or `https:`, such as `javascript:`. After the PPR shell, the redirect goes in the page, where such a URL would run as script.",
		fix: "Redirect to an `http:` or `https:` URL, or to a path.",
	},
	EBI_HANDLE_NOT_CLIENT: {
		cause: 'A server route or layout exports a `handle` that is not from a `"use client"` module.',
		fix: 'Move the `handle` into a module that starts with `"use client"`, such as `users.handle.tsx`, and export it again from the route module: `export { handle } from "./users.handle"`. Server code cannot read `handle`; `useMatches()` reads it in the browser.',
	},
	EBI_PRERENDER_SET_COOKIE: {
		cause:
			"A prerendered page's route `headers` returned `Set-Cookie` at build time. The host serves a static page with the same headers to each visitor, such as from a CDN, so each visitor would get the cookie.",
		fix: "Set the cookie in a loader or an action of a route that is not prerendered, or remove `prerender: true` from the page.",
	},
	EBI_PRERENDER_HEADERS: {
		cause:
			"A prerendered route's loader returned `data()` with headers at build time. A prerendered page has no response to carry them.",
		fix: "Set the headers only when the request needs them, such as when it has a session cookie, or remove `prerender: true` from the route.",
	},
	EBI_PRERENDER_ORIGIN: {
		cause:
			"A prerendered route put the origin of its `url` or its `request` into static output. The build has no visitor, so that origin is not the site's.",
		fix: "Make an absolute URL from the site's origin in the app's configuration, such as an environment value. Or read the origin in a component after `await dynamic()`, or remove `prerender: true` from the route.",
	},
	EBI_PRERENDER_ROUTE_ERROR: {
		cause: "A prerendered route's loader threw or returned an error or a redirect at build time.",
		fix: "Fix the loader, or remove `prerender: true` from the route so that the server renders it on each request. A prerendered error page would go out with status 200.",
	},
	EBI_DEV_NEEDS_APP_SERVER: {
		cause:
			"The dev server is not `app-server start`, so no server answers a page. ebi runs on `@ngrok/app-server` in development and in production.",
		fix: "Add `appServer({ framework: ebiAdapter() })` from `@ngrok/app-server/vite` after `ebi()` in the Vite config, and run `app-server start` in place of `vite dev`.",
	},
	EBI_SITEMAP_ORIGIN: {
		cause:
			"`sitemap()` or `sitemapIndex()` got an `origin` that is not an absolute `http:` or `https:` URL with no path.",
		fix: "Pass the site's origin, such as `\"https://ngrok.com\"`, from the app's configuration. The build has no visitor, so it cannot read the origin from a request.",
	},
	EBI_SITEMAP_PATH: {
		cause:
			"A sitemap entry, or a sitemap of `sitemapIndex()`, has a path that does not start with one `/`, has a control character or a `\\` before its query, or gives a URL of more than 2,048 characters, the most that the sitemap schema takes.",
		fix: 'Give a path of the site with no control character and `/` between its parts, such as `href("/blog/:slug", { params: { slug } })`. The sitemap adds the origin and percent-encodes the path.',
	},
	EBI_SITEMAP_LASTMOD: {
		cause:
			"A sitemap entry's `lastmod` is not a valid `Date`, or a date or date-time that the sitemap schema takes, such as 30 February or a date-time with no seconds.",
		fix: "Pass a `Date`, or a string such as `2026-12-05` or `2026-12-05T10:00:00Z`, with seconds and a zone.",
	},
	EBI_SITEMAP_LIMIT: {
		cause:
			"A sitemap or a sitemap index is over a limit of the sitemaps protocol for one file: 50,000 URLs, or 52,428,800 bytes (50 MiB).",
		fix: "Split the URLs into more than one `sitemap()` route, and list those routes with `sitemapIndex()`. Split an index that is too large into more than one index, and name each on its own `Sitemap:` line of `robots.txt`.",
	},
	EBI_SITEMAP_EMPTY: {
		cause:
			"A sitemap or a sitemap index has no URL. The sitemap schema needs one or more, so a search engine reports the file as an error.",
		fix: "Add an entry, or remove the route until the site has a URL to list. Take the route out of `sitemapIndex()` and `robots.txt` too.",
	},
	EBI_META_TAG: {
		cause:
			"A route's `meta` returned a tag that React refuses to render, such as a `<meta>` with text as its `style`. For a prerendered page with a PPR shell, the build stops.",
		fix: "Fix the tag in the route's `meta`. Each key of a descriptor is an attribute of a `<title>`, `<meta>`, or `<link>` element, with the name and the type of value that React takes.",
	},
	EBI_CSP_NONCE: {
		cause: "The host gave the handler a CSP nonce that is not base64.",
		fix: "Make the nonce from random bytes in base64, as app-server's `contentSecurityPolicy()` does. ebi writes it into HTML attributes.",
	},
} as const satisfies Record<string, { cause: string; fix: string }>;

export type ErrorCode = keyof typeof errors;

type Catalog = Record<ErrorCode, { cause: string; fix: string }>;

/**
 * The catalog that gives each `EbiError` its cause and fix. Why not a plain import: the browser
 * bundle must not carry every code's text. The server entries and the CLI processes set it;
 * the browser's dev overlay looks codes up itself.
 */
let catalog: Catalog | undefined;

/** Gives each `EbiError` from now on the cause and the fix of its code in its message. */
export function setErrorCatalog(next: Catalog): void {
	catalog = next;
}

/**
 * An error from the framework, with a stable `code`. Where the catalog is set (the server, the CLI,
 * and the build), the message carries the code's cause and fix. In the browser it carries the code
 * and the command that explains it.
 *
 * @example
 * throw new EbiError({ code: "EBI_ROUTE_NO_MODULE", detail: "route `home`" });
 */
export class EbiError extends Error {
	public readonly code: ErrorCode;
	/** The fix for the code. `undefined` in the browser, which does not load the catalog. */
	public readonly fix: string | undefined;

	public constructor({ code, detail }: { code: ErrorCode; detail?: string }) {
		const entry = catalog?.[code];
		const where = detail == null ? "" : ` (${detail})`;
		super(
			entry == null
				? `${code}${where}${explainHint(code)}`
				: `${code}: ${entry.cause}${where} Fix: ${entry.fix}`,
		);
		this.name = "EbiError";
		this.code = code;
		this.fix = entry?.fix;
	}
}

/** Whether a string is a known error code. */
export function isErrorCode(value: string): value is ErrorCode {
	return Object.hasOwn(errors, value);
}

/** How a browser `EbiError` message ends: it has no catalog, so it names the command instead. */
function explainHint(code: ErrorCode): string {
	return `. Run \`ebi explain ${code}\` for the cause and the fix.`;
}

/**
 * An error message laid out for the dev error overlay. An `EbiError` message, from the server or
 * from the browser, gets the code's cause, its fix on its own line, and the command that explains
 * the code. Any other message stays as it is.
 *
 * @example
 * overlayMessage("EBI_NOT_FOUND (/nope). Run `ebi explain EBI_NOT_FOUND` for the cause and the fix.");
 * // => "EBI_NOT_FOUND: No route matches the URL. (/nope)\n\nFix: Add a route for the path …\n\nRun `ebi explain EBI_NOT_FOUND` for more."
 */
export function overlayMessage(message: string): string {
	const code = /^EBI_[A-Z_]+/u.exec(message)?.[0];
	if (code == null || !isErrorCode(code)) {
		return message;
	}
	const { cause, fix } = errors[code];
	// Why a match on both ends: a detail can hold any text, such as ` Fix: ` or `).`.
	for (const [head, tail] of [
		[`${code}: ${cause}`, ` Fix: ${fix}`],
		[code, explainHint(code)],
	] as const) {
		if (
			message.length >= head.length + tail.length &&
			message.startsWith(head) &&
			message.endsWith(tail)
		) {
			const where = message.slice(head.length, message.length - tail.length);
			return [
				`${code}: ${cause}${where}`,
				`Fix: ${fix}`,
				`Run \`ebi explain ${code}\` for more.`,
			].join("\n\n");
		}
	}
	return message;
}
