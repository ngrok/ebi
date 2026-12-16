import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { heldQuery } from "./queries.ts";

/** A client page under the session gate whose query never answers. */
export default function Held(): ReactNode {
	const { data } = useQuery(heldQuery);
	return <b id="held">{data ?? "pending"}</b>;
}
