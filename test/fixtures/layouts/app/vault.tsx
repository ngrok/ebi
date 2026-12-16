import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { Where } from "./where.tsx";

export { ErrorBoundary, HydrateFallback } from "./gate-fallback.tsx";

/**
 * A `dynamic` layout whose client component reads a query. The layout itself or a layout above it
 * declares the query. The build has no data of the query, so the layout renders for each request.
 */
export default function Vault(): ReactNode {
	return (
		<section id="vault">
			<Where id="vault-where" />
			<Outlet />
		</section>
	);
}
