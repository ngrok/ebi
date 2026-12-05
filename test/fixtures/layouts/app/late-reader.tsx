"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { lateQuery } from "./queries.ts";

/** Shows the data of the query that its root layout declares. */
export function LateReader(): ReactNode {
	const { data } = useSuspenseQuery(lateQuery);
	return <b id="late-where">{data}</b>;
}
