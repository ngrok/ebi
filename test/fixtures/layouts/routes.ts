import { layout, route } from "../../../dist/core/index.js";
import { shapeQuery, slowQuery } from "./app/queries.ts";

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
			route("probe", "/probe", {
				client: () => import("./app/probe.tsx"),
				prefetch: ({ prefetch }) => {
					prefetch(shapeQuery);
				},
				prerender: true,
			}),
		]),
	]),
];
