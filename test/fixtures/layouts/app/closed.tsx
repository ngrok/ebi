import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { nonce } from "../../../../dist/server/index.js";

/** Why the nonce: at build time it is a placeholder, which a static page must not keep. */
export function meta(): MetaDescriptor[] {
	return [
		{ title: "Closed" },
		{ tagName: "link", rel: "preload", as: "image", href: "/closed.png", nonce: nonce() },
	];
}

/** A layout with no outlet. Its page declares a query that never renders, so the page is static. */
export default function Closed(): ReactNode {
	return <h1 id="closed">Closed</h1>;
}
