import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { tally } from "./tally-store.ts";

/** A layout that shows server state, as the dashboard's header shows the account. */
export function loader(): { count: number; runs: number } {
	tally.layoutRuns += 1;
	return { count: tally.count, runs: tally.layoutRuns };
}

export default function TallyLayout({
	loaderData,
}: {
	loaderData: ReturnType<typeof loader>;
}): ReactNode {
	return (
		<section>
			<p id="tally-layout">Layout {loaderData.count}</p>
			<p id="tally-runs">{loaderData.runs}</p>
			<Outlet />
		</section>
	);
}
