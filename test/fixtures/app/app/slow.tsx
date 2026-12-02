import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { endpointQueries } from "./queries.ts";

export default function Slow(): ReactNode {
	const { data } = useSuspenseQuery(endpointQueries.slow());
	return <h1 id="slow">{data.message}</h1>;
}
