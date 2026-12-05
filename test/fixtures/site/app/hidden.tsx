import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** A prerendered page with `noindex`, as a draft or a thank-you page: no sitemap lists it. */
export function meta(): MetaDescriptor[] {
	return [{ title: "Hidden" }, { name: "Robots", content: "nofollow, NoIndex" }];
}

export default function Hidden(): ReactNode {
	return <h1>Hidden</h1>;
}
