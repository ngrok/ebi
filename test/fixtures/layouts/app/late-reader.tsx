"use client";

import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { lateQuery } from "./queries.ts";

/** Shows the data of the query that its layout declares. */
export function LateReader(): ReactNode {
	const { data } = useSuspenseQuery(lateQuery);
	return <b id="late-where">{data}</b>;
}

/** The same with no wait of its own, so it shows `pending` when its route does not wait for the query. */
export function LatePlain(): ReactNode {
	const { data } = useQuery(lateQuery);
	return <b id="late-plain">{data ?? "pending"}</b>;
}
