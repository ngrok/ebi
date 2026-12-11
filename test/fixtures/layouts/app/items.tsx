"use client";

import type { ReactNode } from "react";

import { useRouteLoaderData } from "../../../../dist/compat/react-router.js";

/** Shows the loader data of the `once` layout, which is an iterator. */
export function Items(): ReactNode {
	const items = useRouteLoaderData<Iterable<string>>("once");
	return <b id="once">{[...(items ?? [])].join(",") || "empty"}</b>;
}
