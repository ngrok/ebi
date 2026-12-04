import { layout, resource, route } from "@ngrok/ebi";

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
	resource("api", "/api/*", { server: () => import("./api.ts") }),
] as const;
export default routes;

declare module "@ngrok/ebi" {
	interface Register {
		routes: typeof routes;
	}
}
