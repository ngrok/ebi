"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { ownQuery } from "./queries.ts";

/** Reads the layout's own data in the render, with no `prefetch` of a route. */
export function TallyCount(): ReactNode {
	const { data } = useSuspenseQuery(ownQuery);
	return <b id="own-seen">{data}</b>;
}
