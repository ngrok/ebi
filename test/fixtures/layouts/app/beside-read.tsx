"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { besideQuery } from "./queries.ts";

/** Shows when the page's query started. */
export function BesideRead(): ReactNode {
	const { data } = useSuspenseQuery(besideQuery);
	return <p id="beside">{data}</p>;
}
