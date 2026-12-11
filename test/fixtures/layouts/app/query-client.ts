// The fixture's Query client, from `ebi({ query: { client } })`.
import { onlineManager, QueryClient } from "@tanstack/react-query";

// Why a wait on the server: the first request of a server then waits for this module, as it does
// for an app's module with a top-level `await`. A check uses that time (see `/throws`).
if (typeof document === "undefined") {
	await new Promise((resolve) => {
		setTimeout(resolve, 100);
	});
}

// Why: a check needs a browser whose Query client is offline (see `/bare-late?offline`).
if (typeof document !== "undefined" && location.search.includes("offline")) {
	onlineManager.setOnline(false);
}

export default function createQueryClient(): QueryClient {
	return new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
}
