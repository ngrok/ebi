import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { tardyQuery } from "./queries.ts";

/** A page that reads its late query with no wait of its own, so it shows `pending` when its route does not wait. */
export default function PlainLate(): ReactNode {
	const { data } = useQuery(tardyQuery);
	return <b id="plain-late">{data ?? "pending"}</b>;
}
