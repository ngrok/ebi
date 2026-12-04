import { layout, route } from "../../../dist/core/index.js";

import { posts } from "./posts.ts";

export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx"), prerender: true }),
		...posts.map((path, index) =>
			route(`post-${String(index)}`, path, {
				server: () => import("./app/post.tsx"),
				prerender: true,
			}),
		),
	]),
];
