import { layout, resource, route } from "../../../dist/core/index.js";

export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx"), prerender: true }),
		route("about", "/about", { server: () => import("./app/about.tsx"), prerender: true }),
		route("pricing", "/pricing", { server: () => import("./app/pricing.tsx"), prerender: true }),
		route("gallery", "/gallery", { server: () => import("./app/gallery.tsx"), prerender: true }),
		route("contact", "/contact", { server: () => import("./app/contact.tsx") }),
		route("steps", "/steps", { server: () => import("./app/steps.tsx") }),
		route("gone", "/gone", { server: () => import("./app/gone.tsx") }),
		route("renders", "/renders", { server: () => import("./app/renders.tsx") }),
		resource("feed", "/feed.xml", { server: () => import("./app/feed.ts"), prerender: true }),
		resource("echo", "/echo/:name", { server: () => import("./app/echo.ts") }),
		route("sign-in", "/sign-in", { server: () => import("./app/sign-in.tsx") }),
		route("leave", "/leave", { server: () => import("./app/leave.tsx") }),
		route("thanks", "/thanks", { server: () => import("./app/thanks.tsx"), prerender: true }),
		route("store", "/store", { server: () => import("./app/store.tsx"), prerender: true }),
	]),
	layout("forced", { server: () => import("./app/forced-root.tsx") }, [
		route("dark", "/dark", { server: () => import("./app/dark.tsx"), prerender: true }),
		route("dark-live", "/dark/live", { server: () => import("./app/dark-live.tsx") }),
	]),
];
