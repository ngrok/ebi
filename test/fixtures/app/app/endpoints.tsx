import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { useSearch } from "../../../../dist/client/index.js";
import { endpointQueries } from "./queries.ts";

export default function Endpoints(): ReactNode {
	const { data } = useSuspenseQuery(endpointQueries.list());
	const { region } = useSearch() as { region: string | null };
	const shown = region == null ? data : data.filter((endpoint) => endpoint.region === region);
	return (
		<>
			<h1>Endpoints</h1>
			<ul>
				{shown.map((endpoint) => (
					<li key={endpoint.id}>
						<a href={`/endpoints/${endpoint.id}`}>{endpoint.url}</a>
					</li>
				))}
			</ul>
		</>
	);
}
