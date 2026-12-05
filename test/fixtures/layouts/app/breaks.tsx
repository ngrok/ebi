import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { plainQuery } from "./queries.ts";

/**
 * Throws in the server's render of a request. Why after the query: the build stops at the query, so
 * the prerender does not reach the error. The browser renders the page in its place.
 */
export default function Breaks(): ReactNode {
	useSuspenseQuery(plainQuery);
	if (typeof document === "undefined") {
		throw new TypeError("the page failed on the server");
	}
	return <b id="recovered">recovered</b>;
}
