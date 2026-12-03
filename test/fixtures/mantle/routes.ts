import { layout, route } from "../../../dist/core/index.js";

export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx"), prerender: true }),
		route("account", "/account", { server: () => import("./app/account.tsx") }),
	]),
	layout("forced", { server: () => import("./app/forced-root.tsx") }, [
		route("brand", "/brand", { server: () => import("./app/brand.tsx"), prerender: true }),
	]),
];
