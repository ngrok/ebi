// Query options as plain objects, so the route table imports no TanStack Query code.
import type { Project } from "./data.ts";

/**
 * The server reads the data module directly, and the browser fetches the API. Both return `null`
 * when nothing has the path.
 */
async function getJson<T>(path: string, signal: AbortSignal): Promise<T | null> {
	if (import.meta.env.SSR) {
		const { serve } = await import("./api.ts");
		return ((await serve(path)) as T | undefined) ?? null;
	}
	const response = await fetch(path, { signal });
	if (response.status === 404) {
		return null;
	}
	if (!response.ok) {
		throw new Error(`${path} returned ${String(response.status)}`);
	}
	return (await response.json()) as T;
}

export const projectQueries = {
	list: () => ({
		queryKey: ["projects"],
		queryFn: async ({ signal }: { signal: AbortSignal }) =>
			(await getJson<Project[]>("/api/projects", signal)) ?? [],
	}),
	detail: (id: string) => ({
		queryKey: ["projects", id],
		queryFn: async ({ signal }: { signal: AbortSignal }) =>
			getJson<Project>(`/api/projects/${id}`, signal),
	}),
};
