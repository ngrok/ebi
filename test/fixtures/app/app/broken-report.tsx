import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { BrowserFailure } from "./browser-failure.tsx";

export { ReportError as ErrorBoundary } from "./browser-failure.tsx";

/** Why: the boundary that catches in the browser replaces the page, so these tags must go. */
export function meta(): MetaDescriptor[] {
	return [{ title: "Broken report" }, { name: "robots", content: "noindex" }];
}

/** A page whose client component fails only in the browser. */
export default function BrokenReport(): ReactNode {
	return (
		<>
			<h1>Broken report</h1>
			<BrowserFailure />
		</>
	);
}
