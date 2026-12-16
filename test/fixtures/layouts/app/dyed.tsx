import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import "./dyed.css";
import { lazyQuery } from "./queries.ts";

/** A client page with a stylesheet, which waits for its query. */
export default function Dyed(): ReactNode {
	const { data } = useSuspenseQuery(lazyQuery);
	return <h2 id="dyed">{data}</h2>;
}
