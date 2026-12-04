import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** A layout whose id is the segment key of its client page, so a match by key alone mixes them up. */
export default function Collision(): ReactNode {
	return (
		<section className="collision-layout">
			<Outlet />
		</section>
	);
}
