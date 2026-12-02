import { layout, route } from "../../../dist/core/index.js";

export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx"), prerender: true }),
		route("about", "/about", { server: () => import("./app/about.tsx"), prerender: true }),
		route("pricing", "/pricing", { server: () => import("./app/pricing.tsx"), prerender: true }),
		route("contact", "/contact", { server: () => import("./app/contact.tsx") }),
		route("thanks", "/thanks", { server: () => import("./app/thanks.tsx"), prerender: true }),
		layout("legal", { server: () => import("./app/legal.tsx"), key: "page" }, [
			route("privacy", "/privacy", { server: () => import("./app/privacy.tsx"), prerender: true }),
			route("tos", "/tos", { server: () => import("./app/tos.tsx"), prerender: true }),
		]),
	]),
];
