import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { brokenQuery } from "./queries.ts";

export { PageBoundary as ErrorBoundary } from "./boundary.tsx";

/** A client page with its own error boundary, whose query fails after its budget. */
export default function Fails(): ReactNode {
	const { data } = useSuspenseQuery(brokenQuery);
	return <b id="fails">{data}</b>;
}
