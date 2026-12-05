import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { tardyQuery } from "./queries.ts";

/** A page that reads a query with no Suspense boundary of its own. */
export default function Slow(): ReactNode {
	const { data } = useSuspenseQuery(tardyQuery);
	// Why the ref: a check must tell a page that hydrated from the server's HTML.
	return (
		<b id="slow" ref={markLive}>
			{data}
		</b>
	);
}

function markLive(): void {
	document.documentElement.dataset.live = "slow";
}
