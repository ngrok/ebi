import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

// Why: the server then fails to load this layout's module, as after a bad deploy. The browser loads it.
if (typeof document === "undefined") {
	throw new Error("the layout's module failed to load");
}

export default function Flaky(): ReactNode {
	return (
		<section id="flaky">
			<Outlet />
		</section>
	);
}
