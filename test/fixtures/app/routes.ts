import { layout, resource, route } from "../../../dist/core/index.js";
import { endpointQueries, whoQueries } from "./app/queries.ts";
import { regionSearch } from "./app/search.ts";

/**
 * Why: under an injected `wait` (see `WAIT_KEY` in `app/data.ts`), the API answers after turns of
 * the event loop, and Valgrind can make those turns take longer than the default budget. The
 * budget's timer still starts and stops for each request, so its cost stays in the count. Why
 * `import.meta.env?.SSR` and no import of `data.ts`: the browser build then drops this check and the
 * data module. Plain Node, as in `ebi routes`, has no `import.meta.env`.
 */
const counted = import.meta.env?.SSR === true && Symbol.for("ebi.fixture.wait") in globalThis;

export default [
	// The fixture's API. The browser fetches it; the server calls the same data module directly.
	resource("api-endpoints", "/api/endpoints", { server: () => import("./app/api.ts") }),
	resource("api-endpoint", "/api/endpoints/:endpointId", { server: () => import("./app/api.ts") }),
	resource("api-slow", "/api/slow", { server: () => import("./app/api.ts") }),
	resource("api-who", "/api/who/:name", { server: () => import("./app/api.ts") }),
	layout("root", { server: () => import("./app/root.tsx") }, [
		// Why outside `shell`: the root has no Suspense boundary, and this page must not need one.
		route("live", "/live", { client: () => import("./app/live.tsx") }),
		layout("shell", { server: () => import("./app/shell.tsx") }, [
			route("endpoints", "/endpoints", {
				client: () => import("./app/endpoints.tsx"),
				search: regionSearch,
				prefetch: ({ prefetch }) => {
					prefetch(endpointQueries.list());
				},
				prerender: true,
				...(counted && { queryTimeoutMs: 3_600_000 }),
			}),
			route("endpoint", "/endpoints/:endpointId", {
				client: () => import("./app/endpoint.tsx"),
				prefetch: ({ params, prefetch }) => {
					prefetch(endpointQueries.detail(params.endpointId ?? ""));
				},
				prerender: true,
			}),
			route("who", "/who/:name", {
				client: () => import("./app/who.tsx"),
				prefetch: ({ params, prefetch }) => {
					prefetch(whoQueries.get(params.name ?? ""));
				},
			}),
			route("usage", "/usage", { server: () => import("./app/usage.tsx") }),
			route("ppr-headers", "/ppr-headers", {
				server: () => import("./app/ppr-headers.tsx"),
				prerender: true,
			}),
			route("crumbs", "/crumbs", { server: () => import("./app/crumbs-page.tsx") }),
			route("crumbs-client", "/crumbs/client", { client: () => import("./app/crumbs-client.tsx") }),
			route("deep", "/deep", { client: () => import("./app/deep.tsx") }),
			route("slow-report", "/slow/report", {
				server: () => import("./app/slow-report.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(endpointQueries.slow());
				},
				queryTimeoutMs: 20,
			}),
			route("broken-report", "/slow/broken", { server: () => import("./app/broken-report.tsx") }),
			layout("report-frame", { server: () => import("./app/report-frame.tsx") }, [
				route("slow-framed", "/slow/framed", {
					server: () => import("./app/slow-report.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(endpointQueries.slow());
					},
					queryTimeoutMs: 20,
				}),
			]),
			route("slow", "/slow", {
				client: () => import("./app/slow.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(endpointQueries.slow());
				},
				queryTimeoutMs: 20,
			}),
		]),
	]),
];
