import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** Why: the page's query misses its budget, and a crawler must still read these tags in the head. */
export function meta({ location }: { location: { pathname: string } }): MetaDescriptor[] {
	return [
		{ title: "Tagged" },
		{ name: "robots", content: "noindex" },
		{ tagName: "link", rel: "canonical", href: location.pathname },
	];
}

/** A prerendered server page with a query. */
export default function Tagged(): ReactNode {
	return <h1 id="tagged">Tagged</h1>;
}
