import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** A layout whose `prefetch` in the route table has no value. */
export default function Ghost(): ReactNode {
	return (
		<>
			<b id="ghost">ghost</b>
			<Outlet />
		</>
	);
}
