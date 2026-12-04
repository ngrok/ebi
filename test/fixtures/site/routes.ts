import { layout, resource, route } from "../../../dist/core/index.js";

export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx"), prerender: true }),
		route("about", "/about", { server: () => import("./app/about.tsx"), prerender: true }),
		route("pricing", "/pricing", { server: () => import("./app/pricing.tsx"), prerender: true }),
		route("gallery", "/gallery", { server: () => import("./app/gallery.tsx"), prerender: true }),
		route("item", "/items/:id", { server: () => import("./app/item.tsx"), prerender: true }),
		route("contact", "/contact", { server: () => import("./app/contact.tsx") }),
		route("steps", "/steps", { server: () => import("./app/steps.tsx") }),
		route("body", "/body", { server: () => import("./app/body.tsx") }),
		route("gone", "/gone", { server: () => import("./app/gone.tsx") }),
		route("renders", "/renders", { server: () => import("./app/renders.tsx") }),
		// Why this id: a lookup by route id must not find a member of `Object.prototype`.
		route("constructor", "/named", { server: () => import("./app/named.tsx") }),
		resource("feed", "/feed.xml", { server: () => import("./app/feed.ts"), prerender: true }),
		resource("echo", "/echo/:name", { server: () => import("./app/echo.ts") }),
		resource("items-release", "/items-release", { server: () => import("./app/item-gate.ts") }),
		route("sign-in", "/sign-in", { server: () => import("./app/sign-in.tsx") }),
		route("leave", "/leave", { server: () => import("./app/leave.tsx") }),
		route("tag", "/tags/:tag", { server: () => import("./app/tag.tsx") }),
		route("moved", "/moved", { server: () => import("./app/moved.tsx") }),
		route("password-reset", "/password/reset", {
			server: () => import("./app/password-reset.tsx"),
		}),
		route("password-forgot", "/password/forgot", {
			server: () => import("./app/password-forgot.tsx"),
		}),
		route("files", "/files/*", { server: () => import("./app/files.tsx") }),
		route("again", "/again", { server: () => import("./app/again.tsx") }),
		route("draft", "/draft", { server: () => import("./app/draft.tsx") }),
		route("thanks", "/thanks", { server: () => import("./app/thanks.tsx"), prerender: true }),
	]),
];
