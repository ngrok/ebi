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
		route("hidden", "/hidden", { server: () => import("./app/hidden.tsx"), prerender: true }),
		route("hidden-header", "/hidden-header", {
			server: () => import("./app/hidden-header.tsx"),
			prerender: true,
		}),
		route("hidden-ppr", "/hidden-ppr", {
			server: () => import("./app/hidden-ppr.tsx"),
			prerender: true,
		}),
		route("ppr-visitor", "/ppr-visitor", {
			server: () => import("./app/ppr-visitor.tsx"),
			prerender: true,
		}),
		route("ppr-strict", "/ppr-strict", {
			server: () => import("./app/ppr-strict.tsx"),
			prerender: true,
		}),
		route("preview", "/preview", { server: () => import("./app/preview.tsx"), prerender: true }),
		route("clash", "/clash", { server: () => import("./app/clash.tsx"), prerender: true }),
		resource("clash-file", "/clash/index.html", {
			server: () => import("./app/clash-file.ts"),
			prerender: true,
		}),
		resource("sitemap", "/sitemap.xml", {
			server: () => import("./app/sitemap.ts"),
			prerender: true,
		}),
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
		route("search", "/search", { server: () => import("./app/search.tsx"), prerender: true }),
		route("thanks", "/thanks", { server: () => import("./app/thanks.tsx"), prerender: true }),
		// Why these paths: a request has the spelling of the URL parser, `/caf%C3%A9`, not the table's.
		route("cafe", "/café", { server: () => import("./app/cafe.tsx"), prerender: true }),
		route("cafe-dish", "/café/:dish", { server: () => import("./app/cafe-dish.tsx") }),
		route("quiet", "/quiet", { server: () => import("./app/quiet.tsx"), intent: false }),
		// Outlet context: a client frame passes it; a nested layout's `Outlet` passes none.
		layout("ctx", { server: () => import("./app/ctx.tsx") }, [
			route("ctx-page", "/ctx", { client: () => import("./app/ctx-page.tsx") }),
			route("ctx-state-page", "/ctx/state", { client: () => import("./app/ctx-state-page.tsx") }),
			route("ctx-plain-page", "/ctx/plain", { client: () => import("./app/ctx-plain-page.tsx") }),
			route("ctx-fail", "/ctx/fail", { server: () => import("./app/ctx-fail.tsx") }),
			layout("ctx-inner", { server: () => import("./app/ctx-inner.tsx") }, [
				route("ctx-inner-page", "/ctx/inner", { client: () => import("./app/ctx-inner-page.tsx") }),
			]),
		]),
		// Revalidation: an action, a fetcher, and `useRevalidator` load the layout's data again.
		layout("tally", { server: () => import("./app/tally.tsx") }, [
			route("tally-page", "/tally", { server: () => import("./app/tally-page.tsx") }),
		]),
		route("tally-shell", "/tally-shell", {
			server: () => import("./app/tally-shell.tsx"),
			prerender: true,
		}),
		// Why this id: it is the segment key of its client page, so a match by key alone mixes them up.
		layout("collision-page@/collision", { server: () => import("./app/collision.tsx") }, [
			route("collision-page", "/collision", { client: () => import("./app/collision-page.tsx") }),
		]),
		resource("tally-bump", "/tally-bump", { server: () => import("./app/tally-bump.ts") }),
		route("view-version", "/view-version", { server: () => import("./app/view-version.tsx") }),
		resource("view-version-read", "/view-version-read", {
			server: () => import("./app/view-version-read.ts"),
		}),
		resource("tally-file", "/tally-file", { server: () => import("./app/tally-file.ts") }),
		layout("ctx-server", { server: () => import("./app/ctx-server.tsx") }, [
			route("ctx-server-page", "/ctx-server", {
				client: () => import("./app/ctx-server-page.tsx"),
			}),
		]),
	]),
];
