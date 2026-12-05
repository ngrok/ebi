import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { isPrerendering } from "../../../../dist/server/index.js";

/** Why `isPrerendering()`: this layout gives a request another value than it gives the build. */
export default function Stage(): ReactNode {
	return (
		<Suspense fallback={<p>Loading</p>}>
			<Outlet context={[isPrerendering() ? "build" : "request"].values()} />
		</Suspense>
	);
}
