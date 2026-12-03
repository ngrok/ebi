import type { ReactNode } from "react";

import { Crumbs } from "./crumbs.tsx";

export { handle } from "./crumbs.handle.tsx";

/** A server route with a `handle`, for `useMatches`. Off the benched pages, so it adds no JS to them. */
export default function CrumbsPage(): ReactNode {
	return (
		<>
			<Crumbs />
			<a href="/crumbs/client">Client crumbs</a>
		</>
	);
}
