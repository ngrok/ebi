import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

export const handle = { crumb: (): string => "Team" };

export default function Team(): ReactNode {
	return (
		<section id="team">
			<a href="/endpoints">Endpoints</a>
			<Outlet />
		</section>
	);
}
