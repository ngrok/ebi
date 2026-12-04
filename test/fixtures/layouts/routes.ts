import { layout, route } from "../../../dist/core/index.js";
import { plainQuery, shapeQuery, slowQuery } from "./app/queries.ts";

export default [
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
		]),
	]),
];
