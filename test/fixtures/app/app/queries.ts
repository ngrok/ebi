// Query options as plain objects, so the route table and server modules import no React Query code.
import type { Endpoint } from "./data.ts";

async function getJson<T>(path: string, signal: AbortSignal): Promise<T> {
	// The server calls the data module directly; the browser fetches the API.
	if (import.meta.env.SSR) {
		const { serve } = await import("./data.ts");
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
	broken: () => ({
		queryKey: ["broken"],
		queryFn: async ({ signal }: { signal: AbortSignal }) => getJson<never>("/api/broken", signal),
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
			getJson<{ name: string }>(`/api/who/${name}`, signal),
	}),
};
