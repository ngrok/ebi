import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { turnQuery } from "./queries.ts";

/** Shows which answer of `turnQuery` in the process the page got. */
export default function Tallied(): ReactNode {
	const { data } = useSuspenseQuery(turnQuery);
	return <b id="turn-answer">{data}</b>;
}
