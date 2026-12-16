import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { Where } from "./where.tsx";

/** A server layout whose client component reads the query of the layout's `prefetch`. */
export default function Team(): ReactNode {
	return (
		<>
			<Where />
			<Outlet />
		</>
	);
}
