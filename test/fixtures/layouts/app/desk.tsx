import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { Where } from "./where.tsx";

/** A layout that reads its own query, with a boundary for its page. */
export default function Desk(): ReactNode {
	return (
		<>
			<Where />
			<Suspense fallback={<p id="desk-loading">Loading</p>}>
				<Outlet />
			</Suspense>
		</>
	);
}
