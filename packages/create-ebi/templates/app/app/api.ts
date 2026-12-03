import { getProject, listProjects } from "./data.ts";

/** The body for an API path, or `undefined` when no endpoint matches. */
export async function serve(pathname: string): Promise<unknown> {
	if (pathname === "/api/projects") {
		return listProjects();
	}
	const match = /^\/api\/projects\/(?<id>[\w-]+)$/u.exec(pathname);
	return match?.groups?.id == null ? undefined : getProject(match.groups.id);
}
