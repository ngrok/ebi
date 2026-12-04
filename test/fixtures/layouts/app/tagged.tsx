import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";

/**
 * Why: the page's query misses its budget, and a crawler must still read these tags in the head.
 * Why a price of `0`: React reads a `0` as no content when it looks for the tag of the server's HTML.
 * Each search param gives a request a tag that the build does not have: `?srcset` a link that React
 * leaves in its place, `?object` a value that Flight sends as another text, and `?style` a tag that
 * React refuses.
 */
export function meta({
	location,
	url,
}: {
	location: { pathname: string };
	url: URL;
}): MetaDescriptor[] {
	return [
		{ title: "Tagged" },
		{ name: "robots", content: "noindex" },
		{ tagName: "link", rel: "canonical", href: location.pathname },
		{ property: "product:price:amount", content: 0 },
		...(url.searchParams.has("srcset")
			? [{ tagName: "link", rel: "preload", as: "image", imageSrcSet: `${PIXEL} 1x` }]
			: []),
		...(url.searchParams.has("object")
			? [{ name: "edition", content: new URLSearchParams({ edition: "blue" }) }]
			: []),
		...(url.searchParams.has("style") ? [{ name: "theme", style: "color: blue" }] : []),
	];
}

/** Why a data URL: the browser must not ask the server for the image. */
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** A prerendered server page with a query. Why the input: a new render in the browser empties it. */
export default function Tagged(): ReactNode {
	return (
		<>
			<h1 id="tagged">Tagged</h1>
			<input id="draft" />
		</>
	);
}
