import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** A server layout that passes a context that can go to the browser. */
export default function CtxServer(): ReactNode {
	return (
		<main>
			<Outlet context={{ from: "server", at: new Date(0) }} />
		</main>
	);
}
