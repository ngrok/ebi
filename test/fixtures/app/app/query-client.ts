// The app's own Query client, from `ebi({ query: { client } })`. Each client gets an id, so a check
// sees one client for each server request, and its cache records each failed query.
import { QueryCache, QueryClient } from "@tanstack/react-query";

let made = 0;

export default function createQueryClient(): QueryClient {
	made += 1;
	const id = made;
	const client = new QueryClient({
		defaultOptions: { queries: { staleTime: 30_000, retry: false } },
		queryCache: new QueryCache({
			onError: (_error, query) => {
				const failed = globalThis as { failedQueries?: unknown[] };
				failed.failedQueries = [...(failed.failedQueries ?? []), query.queryKey];
			},
		}),
	});
	Reflect.set(client, "fixtureId", id);
	return client;
}
