// The Query client that the router makes when the app gives none, and the dev check of an app's own.
import { QueryClient } from "@tanstack/react-query";

/** Makes ebi's default client: a 30-second `staleTime`, and no retry. */
export function createQueryClient(): QueryClient {
	return new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
}

let warned = false;

/**
 * Warns once in dev when the client's default `staleTime` is 0. Why: a query that the server
 * streamed in or that a hover prefetched is stale at once, so the page fetches it again on mount,
 * and a prefetched navigation makes requests again.
 *
 * @example
 * warnZeroStaleTime(new QueryClient()); // logs one warning
 */
export function warnZeroStaleTime(client: QueryClient): void {
	const staleTime = client.getDefaultOptions().queries?.staleTime ?? 0;
	if (warned || staleTime !== 0) {
		return;
	}
	warned = true;
	// oxlint-disable-next-line no-console -- a dev warning; the browser console is where a developer looks.
	console.warn(
		"[ebi] The Query client's default `staleTime` is 0, so each prefetched or server-streamed query fetches again on mount. Set `defaultOptions.queries.staleTime` in the client that `ebi({ query: { client } })` names, such as 30_000.",
	);
}
