import { layout, resource, route } from "../../../dist/core/index.js";

export default [
	resource("hits", "/api/hits", { server: () => import("./app/hits.ts") }),
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx") }),
		route("board", "/board", { client: () => import("./app/board.tsx") }),
		layout("panel", { client: () => import("./app/panel.tsx") }, [
			route("panel-board", "/panel/board", { client: () => import("./app/board.tsx") }),
		]),
		route("slow", "/slow", { server: () => import("./app/slow.tsx") }),
		route("broken", "/broken", { server: () => import("./app/broken.tsx") }),
		route("no-default", "/no-default", { server: () => import("./app/no-default.tsx") }),
		layout("refuser", { server: () => import("./app/refuser.tsx"), dynamic: true }, [
			route("refused", "/refused", { server: () => import("./app/home.tsx") }),
		]),
	]),
];
