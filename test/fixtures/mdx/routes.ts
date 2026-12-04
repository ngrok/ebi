import { layout, route } from "../../../dist/core/index.js";

export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx") }),
		route("post", "/post", { server: () => import("./app/post.mdx"), prerender: true }),
	]),
];
