import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { dynamic } from "../../../../dist/server/index.js";

/** Renders its children in the dynamic hole of a PPR shell. */
async function Gate({ children }: { children: ReactNode }): Promise<ReactNode> {
	await dynamic();
	return children;
}

/** A server layout whose outlet is in a hole, so the page under it renders after the head leaves. */
export default function Veil(): ReactNode {
	return (
		<Suspense fallback={<p id="veil-loading">Loading</p>}>
			<Gate>
				<Outlet />
			</Gate>
		</Suspense>
	);
}
