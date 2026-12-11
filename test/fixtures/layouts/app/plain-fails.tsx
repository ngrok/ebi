import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { brokenQuery } from "./queries.ts";

/** A page that reads a query that fails after its budget, with no wait and no throw of its own. */
export default function PlainFails(): ReactNode {
	const { status } = useQuery(brokenQuery);
	return <b id="plain-fails">{status}</b>;
}
