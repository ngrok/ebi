// Query options as plain objects, so the route table and server modules import no React Query code.
import type { Endpoint } from "./data.ts";

/**
 * The data module, loaded once on the server. Why one promise: an `import()` on each request costs
 * about 33 µs of module lookup, which the other variants' fixtures do not pay. Why not a static
 * import: the browser build then drops the module, since only the server branch reads it.
 */
let dataModule: Promise<typeof import("./data.ts")> | undefined;

async function getJson<T>(path: string, signal: AbortSignal): Promise<T> {
	// The server calls the data module directly; the browser fetches the API.
	if (import.meta.env.SSR) {
		const { serve } = await (dataModule ??= import("./data.ts"));
		return (await serve(path)) as T;
	}
	const response = await fetch(path, { signal });
	if (!response.ok) {
		throw new Error(`${path} answered ${response.status}`);
	}
	return (await response.json()) as T;
}

export const endpointQueries = {
	list: () => ({
		queryKey: ["endpoints"],
		queryFn: async ({ signal }: { signal: AbortSignal }) =>
			getJson<Endpoint[]>("/api/endpoints", signal),
	}),
	detail: (id: string) => ({
		queryKey: ["endpoints", id],
		queryFn: async ({ signal }: { signal: AbortSignal }) =>
			getJson<Endpoint>(`/api/endpoints/${id}`, signal),
	}),
	slow: () => ({
		queryKey: ["slow"],
		queryFn: async ({ signal }: { signal: AbortSignal }) =>
			getJson<{ message: string }>("/api/slow", signal),
	}),
};

export const whoQueries = {
	get: (name: string) => ({
		queryKey: ["who", name],
		queryFn: async ({ signal }: { signal: AbortSignal }) =>
			getJson<{ name: string }>(`/api/who/${encodeURIComponent(name)}`, signal),
	}),
};
