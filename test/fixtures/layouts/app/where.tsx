"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { whereQuery } from "./queries.ts";

/** Shows the data of the query that its layout declares. Why `id`: a page can show the query two times. */
export function Where({ id = "where" }: { id?: string }): ReactNode {
	const { data } = useSuspenseQuery(whereQuery);
	return <b id={id}>{data}</b>;
}
