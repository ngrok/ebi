import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** A client layout with a boundary around its outlet, so the browser loads the page's module with this one. */
export default function Vat(): ReactNode {
	return (
		<Suspense fallback={<p id="vat-loading">Loading</p>}>
			<Outlet />
		</Suspense>
	);
}
