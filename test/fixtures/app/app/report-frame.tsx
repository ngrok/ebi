import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** Why: a layout inside the boundary that renders again in the browser sets tags of its own too. */
export function meta(): MetaDescriptor[] {
	return [
		{ name: "description", content: "Reports" },
		{ tagName: "link", rel: "canonical", href: "/slow" },
	];
}

/** Why: a layout between the shell's Suspense boundary and a page that renders in the browser. */
export default function ReportFrame(): ReactNode {
	return (
		<article>
			<Outlet />
		</article>
	);
}
