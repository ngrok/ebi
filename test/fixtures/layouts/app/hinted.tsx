import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { hintQuery } from "./queries.ts";

/** Renders the element that the server's query returned. */
export default function Hinted(): ReactNode {
	const { data } = useSuspenseQuery(hintQuery);
	return <b id="hinted">{data.view}</b>;
}
