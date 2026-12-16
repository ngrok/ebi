import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { stuckQuery } from "./queries.ts";

/** A client page whose query never answers. */
export default function Stuck(): ReactNode {
	const { data } = useSuspenseQuery(stuckQuery);
	return <b id="stuck">{data}</b>;
}
