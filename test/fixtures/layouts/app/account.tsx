import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { Where } from "./where.tsx";

/** A client layout that reads the query of its own `prefetch`. */
export default function Account(): ReactNode {
	return (
		<>
			<Where />
			<Outlet />
		</>
	);
}
