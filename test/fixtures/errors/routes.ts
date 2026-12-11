import { layout, resource, route } from "../../../dist/core/index.js";
import type { HandleError } from "../../../dist/core/index.js";

import { tabSearch } from "./app/search.ts";
import { capture } from "./app/tracker/index.ts";

export const handleError: HandleError = async (error, info) => {
	capture(error, info);
	// An async hook that rejects, as a tracker that is down does. The server must stay up.
	if (new URL(info.request.url).searchParams.has("reject")) {
		throw new Error("the tracker is down");
	}
};

export default [
	resource("handled", "/handled", { server: () => import("./app/handled.ts") }),
	resource("boom", "/boom/:itemId", { server: () => import("./app/boom.ts") }),
	layout("root", { server: () => import("./app/root.tsx") }, [
		layout("docs", { server: () => import("./app/docs.tsx") }, [
			route("index", "/docs", { server: () => import("./app/index.tsx") }),
			route("missing", "/docs/missing", { server: () => import("./app/missing.tsx") }),
			route("broken", "/docs/broken", { server: () => import("./app/broken.tsx") }),
			route("own", "/docs/own", { server: () => import("./app/own.tsx") }),
			route("gone", "/docs/gone", { server: () => import("./app/gone.tsx") }),
			route("act", "/docs/act", { server: () => import("./app/act.tsx") }),
			route("old", "/docs/old", { server: () => import("./app/old.tsx") }),
			route("client", "/docs/client", {
				client: () => import("./app/client.tsx"),
				search: tabSearch,
			}),
		]),
		layout("shaky", { server: () => import("./app/shaky.tsx") }, [
			route("shaky-page", "/shaky", { server: () => import("./app/shaky-page.tsx") }),
		]),
		layout("twice", { server: () => import("./app/twice-layout.tsx") }, [
			route("twice-page", "/twice", { server: () => import("./app/twice-page.tsx") }),
		]),
		route("rethrow", "/rethrow", { server: () => import("./app/rethrow.tsx") }),
		route("void-throw", "/void-throw", { server: () => import("./app/void-throw.tsx") }),
		route("void-suspense", "/void-suspense", { server: () => import("./app/void-suspense.tsx") }),
		layout("hdr", { server: () => import("./app/hdr.tsx") }, [
			route("hdr-page", "/hdr", { server: () => import("./app/hdr-page.tsx") }),
		]),
		layout("fallback", { server: () => import("./app/fallback.tsx") }, [
			route("fallback-page", "/fallback", { server: () => import("./app/fallback-page.tsx") }),
			layout("fallback-mid", { server: () => import("./app/fallback-mid.tsx") }, [
				route("fallback-two", "/fallback-two", { server: () => import("./app/fallback-page.tsx") }),
			]),
			layout(
				"fallback-client-layout",
				{ server: () => import("./app/fallback-client-layout.tsx") },
				[
					route("fallback-client", "/fallback-client", {
						client: () => import("./app/fallback-client.tsx"),
						search: tabSearch,
					}),
					route("fallback-client-own", "/fallback-client-own", {
						client: () => import("./app/fallback-client-own.tsx"),
						search: tabSearch,
					}),
				],
			),
			route("fallback-render", "/fallback-render", {
				server: () => import("./app/fallback-render.tsx"),
			}),
		]),
		// `meta` on an error page: the route whose loader or action failed gets the error.
		layout("titled", { server: () => import("./app/titled.tsx") }, [
			route("titled-home", "/titled", { server: () => import("./app/titled-page.tsx") }),
			route("titled-bubble", "/titled/bubble", { server: () => import("./app/titled-page.tsx") }),
			route("titled-render", "/titled/render", { server: () => import("./app/titled-page.tsx") }),
			route("titled-missing", "/titled/missing", {
				server: () => import("./app/titled-missing.tsx"),
			}),
			route("titled-unsafe", "/titled/unsafe", { server: () => import("./app/titled-unsafe.tsx") }),
		]),
		layout("legacy", { server: () => import("./app/legacy.tsx") }, [
			route("legacy-page", "/legacy", { server: () => import("./app/index.tsx") }),
		]),
	]),
];
