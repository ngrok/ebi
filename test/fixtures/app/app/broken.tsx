import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { endpointQueries } from "./queries.ts";

export default function Broken(): ReactNode {
	const { status } = useQuery(endpointQueries.broken());
	return <p id="broken">{status}</p>;
}
