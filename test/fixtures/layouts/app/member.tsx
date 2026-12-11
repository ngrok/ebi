import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { plainQuery } from "./queries.ts";

/** A client page with a query of its own, under a layout that declares another. */
export default function Member(): ReactNode {
	const { data } = useSuspenseQuery(plainQuery);
	return <b id="member">{data.shape}</b>;
}
