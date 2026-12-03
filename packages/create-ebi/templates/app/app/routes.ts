import { layout, route } from "@ngrok/ebi";

import { projectQueries } from "./queries.ts";

const routes = [
	layout("root", { server: () => import("./root.tsx") }, [
		route("projects", "/", {
			client: () => import("./projects.tsx"),
			prefetch: ({ prefetch }) => {
				prefetch(projectQueries.list());
			},
			prerender: true,
		}),
		route("project", "/projects/:projectId", {
			client: () => import("./project.tsx"),
			prefetch: ({ params, prefetch }) => {
				prefetch(projectQueries.detail(params.projectId));
			},
		}),
		route("settings", "/settings", { server: () => import("./settings.tsx") }),
	]),
] as const;
export default routes;

declare module "@ngrok/ebi" {
	interface Register {
		routes: typeof routes;
	}
}

/** The app's API: the server calls it for each request under `/api/`. */
export async function api(request: Request): Promise<Response | null> {
	const { serve } = await import("./api.ts");
	const body = await serve(new URL(request.url).pathname);
	return body === undefined ? null : Response.json(body);
}
