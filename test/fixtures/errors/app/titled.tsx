import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";

export { TitledBoundary as ErrorBoundary } from "./boundaries.tsx";

/** A layout with tags of its own, which the `meta` of a failed route under it replaces by key. */
export function meta(): MetaDescriptor[] {
	return [{ title: "Titled" }, { name: "description", content: "The titled pages" }];
}

export default function Titled(): ReactNode {
	return (
		<main>
			<p id="titled-layout">titled layout</p>
			<Outlet />
		</main>
	);
}
