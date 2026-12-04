import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** `?own` gives a request its own canonical link, which the build does not have. */
export function meta({ url }: { url: URL }): MetaDescriptor[] {
	return url.searchParams.has("own")
		? [{ tagName: "link", rel: "canonical", href: "/sheeted" }]
		: [];
}

/** A prerendered server page with a query, under a layout with a canonical link. */
export default function Sheeted(): ReactNode {
	return <h1 id="sheeted">Sheeted</h1>;
}
