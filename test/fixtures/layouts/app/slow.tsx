import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { slowQuery } from "./queries.ts";

/** A page that reads a query with no Suspense boundary above it. */
export default function Slow(): ReactNode {
	const { data } = useSuspenseQuery(slowQuery);
	return <b id="slow">{data}</b>;
}
