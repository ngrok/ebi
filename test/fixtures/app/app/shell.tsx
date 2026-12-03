import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** The app chrome: a server layout, so it is in the static shell. The page under it is the dynamic hole. */
export default function Shell(): ReactNode {
	return (
		<div>
			<nav>
				<a href="/endpoints">Endpoints</a> <a href="/endpoints?region=eu">EU</a>{" "}
				<a href="/usage">Usage</a> <a href="/slow">Slow</a>
			</nav>
			<Suspense fallback={<p id="skeleton">Loading</p>}>
				<Outlet />
			</Suspense>
		</div>
	);
}
