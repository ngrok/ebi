import type { ReactNode } from "react";

import { Crumbs } from "./crumbs.tsx";

export const handle = { crumb: (): string => "Client crumb" };

/** A client route with a `handle`, which `useMatches` reads from this module. */
export default function CrumbsClient(): ReactNode {
	return <Crumbs />;
}
