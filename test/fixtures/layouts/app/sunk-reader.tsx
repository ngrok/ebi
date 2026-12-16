"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { brokenQuery } from "./queries.ts";

/** Reads the query that its root layout declares, which fails. */
export function SunkReader(): ReactNode {
	const { data } = useSuspenseQuery(brokenQuery);
	return <b id="sunk">{data}</b>;
}
