import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

export { DocsBoundary as ErrorBoundary } from "./boundaries.tsx";

export default function Docs(): ReactNode {
	return (
		<main>
			<p id="docs-layout">docs layout</p>
			<Outlet />
		</main>
	);
}
