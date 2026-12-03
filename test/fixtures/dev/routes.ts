import { layout, route } from "../../../dist/core/index.js";

export default [
	layout("root", { server: () => import("./app/root.tsx") }, [
		route("home", "/", { server: () => import("./app/home.tsx") }),
		route("board", "/board", { client: () => import("./app/board.tsx") }),
		route("slow", "/slow", { server: () => import("./app/slow.tsx") }),
		route("broken", "/broken", { server: () => import("./app/broken.tsx") }),
		route("no-default", "/no-default", { server: () => import("./app/no-default.tsx") }),
	]),
];

let hits = 0;
/** Counts API calls, so a check can prove that an edit refetched nothing. */
export async function api(request: Request): Promise<Response | null> {
	if (new URL(request.url).pathname === "/api/hits") {
		hits += 1;
		return Response.json({ hits });
	}
	return null;
}
