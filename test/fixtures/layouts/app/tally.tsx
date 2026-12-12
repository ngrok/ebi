import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { TallyCount } from "./tally-count.tsx";

/** A layout with data of its own, in a boundary beside the boundary of its page. */
export default function Tally(): ReactNode {
	return (
		<>
			<Suspense fallback={<p>Loading the tally</p>}>
				<TallyCount />
			</Suspense>
			<Suspense fallback={<p>Loading</p>}>
				<Outlet />
			</Suspense>
		</>
	);
}
