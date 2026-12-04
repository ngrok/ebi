import { layout, route } from "../../../dist/core/index.js";

export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		layout("held", { server: () => import("./app/held.tsx") }, [
			route("held-page", "/held/:page", { server: () => import("./app/held-page.tsx") }),
			route("late", "/late", { client: () => import("./app/late.tsx") }),
		]),
	]),
];
