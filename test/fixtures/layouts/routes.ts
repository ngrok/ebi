import { layout, resource, route } from "../../../dist/core/index.js";
import type { HandleError } from "../../../dist/core/index.js";
import { hintQuery, plainQuery, shapeQuery, slowQuery } from "./app/queries.ts";
import { capture } from "./app/tracker.ts";

export const handleError: HandleError = capture;

export default [
	resource("handled", "/handled", { server: () => import("./app/handled.ts") }),
	layout("root", { server: () => import("./app/root.tsx") }, [
		// Why outside `frame`: the root has no Suspense boundary, so the page's queries suspend the whole
		// document, and the shell of the build has an empty prelude.
		route("bare", "/bare", {
			client: () => import("./app/bare.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(slowQuery);
			},
			prerender: true,
		}),
		layout("frame", { server: () => import("./app/frame.tsx") }, [
			// The server sends this page's query as JSON text.
			route("plain", "/plain", {
				client: () => import("./app/plain.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
			// JSON does not hold this page's query data, so the server sends it as Flight data.
			route("probe", "/probe", {
				client: () => import("./app/probe.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(shapeQuery);
				},
				prerender: true,
			}),
			// The query misses the budget, so the server sends its promise, which only Flight can.
			route("late", "/late", {
				client: () => import("./app/late.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(slowQuery);
				},
				queryTimeoutMs: 1,
				prerender: true,
			}),
			// The data of the query holds a server component that asks for a preload.
			route("hinted", "/hinted", {
				client: () => import("./app/hinted.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(hintQuery);
				},
				prerender: true,
			}),
			// The page throws in the server's render of each request, with no Flight render to report it.
			route("breaks", "/breaks", {
				client: () => import("./app/breaks.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
			// The page's `prefetch` throws for each request. The build runs no `prefetch`.
			route("throws", "/throws", {
				client: () => import("./app/plain.tsx"),
				prefetch: () => {
					throw new Error("declaring queries failed");
				},
				prerender: true,
			}),
			// A server page with its own tags, whose query misses the budget.
			route("tagged", "/tagged", {
				server: () => import("./app/tagged.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(slowQuery);
				},
				queryTimeoutMs: 1,
				prerender: true,
			}),
			// The layout has a link that is the canonical link and a stylesheet.
			layout("sheet", { server: () => import("./app/sheet.tsx") }, [
				route("sheeted", "/sheeted", {
					server: () => import("./app/sheeted.tsx"),
					prefetch: ({ prefetch }) => {
						prefetch(slowQuery);
					},
					queryTimeoutMs: 1,
					prerender: true,
				}),
			]),
		]),
		// This layout renders no outlet, so the page's queries make no hole and the page is static.
		layout("closed", { server: () => import("./app/closed.tsx") }, [
			route("shut", "/shut", {
				client: () => import("./app/plain.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
		]),
		// A `dynamic` session gate: the shell goes out before its loader runs.
		layout("gate", { server: () => import("./app/gate.tsx"), dynamic: true }, [
			route("gated", "/gated", { server: () => import("./app/gated.tsx"), prerender: true }),
			route("gated-client", "/gated/client", {
				client: () => import("./app/gated-client.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
		]),
		// This layout reads `isPrerendering()`, so no request takes it from the build.
		layout("stage", { server: () => import("./app/stage.tsx") }, [
			route("staged", "/staged", {
				client: () => import("./app/plain.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(plainQuery);
				},
				prerender: true,
			}),
		]),
	]),
];
