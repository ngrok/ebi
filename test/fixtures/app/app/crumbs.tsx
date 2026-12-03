"use client";
import type { ReactNode } from "react";

import { useMatches } from "../../../../dist/compat/react-router.js";

type Crumb = { crumb?: () => string } | undefined;

/** The breadcrumb from each matched route's `handle`, as dashboard layouts build it. */
export function Crumbs(): ReactNode {
	const crumbs = useMatches()
		.map((match) => (match.handle as Crumb)?.crumb?.())
		.filter((crumb) => crumb != null);
	return <p id="crumbs">{crumbs.join(" / ")}</p>;
}
