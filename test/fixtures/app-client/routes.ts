import { layout, resource, route } from "../../../dist/core/index.js";
import { endpointQueries, whoQueries } from "../app/app/queries.ts";
import { regionSearch } from "../app/app/search.ts";

export default [
	// The fixture's API. The browser fetches it; the server calls the same data module directly.
	resource("api-endpoints", "/api/endpoints", { server: () => import("../app/app/api.ts") }),
	resource("api-endpoint", "/api/endpoints/:endpointId", {
		server: () => import("../app/app/api.ts"),
	}),
	resource("api-who", "/api/who/:name", { server: () => import("../app/app/api.ts") }),
	layout("root", { client: () => import("./app/root.tsx") }, [
		layout("shell", { client: () => import("./app/shell.tsx") }, [
			route("endpoints", "/endpoints", {
				client: () => import("../app/app/endpoints.tsx"),
				search: regionSearch,
				prefetch: ({ prefetch }) => {
					prefetch(endpointQueries.list());
				},
				prerender: true,
			}),
			route("endpoint", "/endpoints/:endpointId", {
				client: () => import("../app/app/endpoint.tsx"),
				prefetch: ({ params, prefetch }) => {
					prefetch(endpointQueries.detail(params.endpointId ?? ""));
				},
				prerender: true,
			}),
			// The endpoints page with no PPR shell, so each request renders the whole document.
			route("endpoints-live", "/live/endpoints", {
				client: () => import("../app/app/endpoints.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(endpointQueries.list());
				},
			}),
			// The page's data and its query echo the URL, so a visitor puts any text into the document.
			route("who", "/who/:name", {
				client: () => import("../app/app/who.tsx"),
				prefetch: ({ params, prefetch }) => {
					prefetch(whoQueries.get(params.name ?? ""));
				},
			}),
			// This page has no boundary of its own, so the shell's boundary gets its error.
			route("broken", "/broken", { client: () => import("./app/broken.tsx") }),
			// The server fails to load this layout's module, and the page under it refuses a region.
			layout("flaky", { client: () => import("./app/flaky.tsx") }, [
				route("flaky-endpoints", "/flaky/endpoints", {
					client: () => import("../app/app/endpoints.tsx"),
					search: regionSearch,
				}),
			]),
		]),
		// Each module of this branch waits before it loads on the server, and the page refuses a region.
		layout("held-outer", { client: () => import("./app/held-outer.tsx") }, [
			layout("held-inner", { client: () => import("./app/held-inner.tsx") }, [
				route("held-page", "/held/page", {
					client: () => import("./app/held-page.tsx"),
					search: regionSearch,
				}),
			]),
		]),
		// A second client layout, so a navigation enters a layout whose module the page lacks.
		layout("team", { client: () => import("./app/team.tsx") }, [
			route("members", "/team/members", { client: () => import("./app/members.tsx") }),
		]),
	]),
];
