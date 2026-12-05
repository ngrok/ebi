import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { useNonce, useOutletContext } from "../../../../dist/client/index.js";
import { useRouteLoaderData } from "../../../../dist/compat/react-router.js";

/** Shows each value that a page gets from its layout and from the server's query. */
export function Show({
	query,
}: {
	query: { queryKey: string[]; queryFn: () => Promise<unknown> };
}): ReactNode {
	const { data } = useSuspenseQuery(query);
	const items = useOutletContext<Iterable<string>>();
	return (
		<>
			{/* Why the values: the browser gets a `URLSearchParams` from Flight as its entries. */}
			<b id="shape">{typeof data === "string" ? data : String(Object.values(data ?? {}))}</b>
			<b id="items">{[...items].join(",") || "empty"}</b>
			<b id="loader-data">{String(useRouteLoaderData("frame"))}</b>
			{/* Why here: the page renders in the request, after its query, so it needs the request's nonce. */}
			<script id="page-script" nonce={useNonce()}>
				{"window.pageScriptRan = true;"}
			</script>
		</>
	);
}
