import { getProject, listProjects } from "./data.ts";

/** The body for an API path, or `undefined` when no endpoint matches. */
export async function serve(pathname: string): Promise<unknown> {
	if (pathname === "/api/projects") {
		return listProjects();
	}
	const match = /^\/api\/projects\/(?<id>[\w-]+)$/u.exec(pathname);
	return match?.groups?.id == null ? undefined : getProject(match.groups.id);
}

/** The `/api/*` resource route: the browser fetches the same data that the server reads directly. */
export async function loader({ request }: { request: Request }): Promise<Response> {
	const body = await serve(new URL(request.url).pathname);
	return body === undefined ? new Response("Not Found", { status: 404 }) : Response.json(body);
}
