import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { whoQueries } from "./queries.ts";

/** Renders the name from the page's query, and the id of the Query client that holds it. */
export default function Who({ params }: { params: { name: string } }): ReactNode {
	const { data } = useSuspenseQuery(whoQueries.get(params.name));
	const client = useQueryClient();
	return (
		// Why no warning: the server's ids count across requests, and each document's browser counts from 1.
		<p id="who" data-client={String(Reflect.get(client, "fixtureId"))} suppressHydrationWarning>
			{data.name}
		</p>
	);
}
