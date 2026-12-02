import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { endpointQueries } from "./queries.ts";

export default function Endpoints(): ReactNode {
	const { data } = useSuspenseQuery(endpointQueries.list());
	return (
		<>
			<h1>Endpoints</h1>
			<ul>
				{data.map((endpoint) => (
					<li key={endpoint.id}>
						<a href={`/endpoints/${endpoint.id}`}>{endpoint.url}</a>
					</li>
				))}
			</ul>
		</>
	);
}
