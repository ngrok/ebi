import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { wardQuery } from "./queries.ts";

/** A client layout under the session gate that reads the query of its own `prefetch`. */
export default function Ward(): ReactNode {
	const { data } = useSuspenseQuery(wardQuery);
	return (
		<>
			<b id="ward">{data}</b>
			<Outlet />
		</>
	);
}
