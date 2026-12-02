import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { endpointQueries } from "./queries.ts";

export default function Endpoint({ params }: { params: { endpointId?: string } }): ReactNode {
	const { data } = useSuspenseQuery(endpointQueries.detail(params.endpointId ?? ""));
	return (
		<>
			<h1 id="endpoint">{data.url}</h1>
			<p>Region {data.region}</p>
		</>
	);
}
