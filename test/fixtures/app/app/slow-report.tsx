import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** Why: its query misses the budget, so the page renders in the browser, and its tags must not. */
export function meta(): MetaDescriptor[] {
	return [{ title: "Slow report" }, { name: "robots", content: "noindex" }];
}

/** A server page whose query misses the server's budget. */
export default function SlowReport(): ReactNode {
	return <h1 id="slow-report">Slow report</h1>;
}
