import { layout, resource, route } from "../../../dist/core/index.js";
import { endpointQueries } from "./app/queries.ts";
import { regionSearch } from "./app/search.ts";

const api = () => import("./app/api.ts");

export default [
	// The fixture's API. The browser fetches it; the server calls the same data module directly.
	resource("api-endpoints", "/api/endpoints", { server: api }),
	resource("api-endpoint", "/api/endpoints/:endpointId", { server: api }),
	resource("api-slow", "/api/slow", { server: api }),
	layout("root", { server: () => import("./app/root.tsx") }, [
		// Why outside `shell`: the root has no Suspense boundary, and this page must not need one.
		route("live", "/live", { client: () => import("./app/live.tsx") }),
		// A layout whose client island hydrates after a navigation, for the checks of issue #76.
		layout("held", { server: () => import("./app/held.tsx") }, [
			route("held-page", "/held/:page", { server: () => import("./app/held-page.tsx") }),
		]),
		layout("shell", { server: () => import("./app/shell.tsx") }, [
			route("endpoints", "/endpoints", {
				client: () => import("./app/endpoints.tsx"),
				search: regionSearch,
				prefetch: ({ prefetch }) => {
					prefetch(endpointQueries.list());
				},
				prerender: true,
			}),
			route("endpoint", "/endpoints/:endpointId", {
				client: () => import("./app/endpoint.tsx"),
				prefetch: ({ params, prefetch }) => {
					prefetch(endpointQueries.detail(params.endpointId ?? ""));
				},
				prerender: true,
			}),
			route("usage", "/usage", { server: () => import("./app/usage.tsx") }),
			route("crumbs", "/crumbs", { server: () => import("./app/crumbs-page.tsx") }),
			route("crumbs-client", "/crumbs/client", { client: () => import("./app/crumbs-client.tsx") }),
			route("deep", "/deep", { client: () => import("./app/deep.tsx") }),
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
