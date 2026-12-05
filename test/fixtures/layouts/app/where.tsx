"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { whereQuery } from "./queries.ts";

/** Shows the data of the query that its layout declares. */
export function Where(): ReactNode {
	const { data } = useSuspenseQuery(whereQuery);
	return <b id="where">{data}</b>;
}
