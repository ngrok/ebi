import type { ReactNode } from "react";

import { data } from "../../../../dist/server/index.js";
import { Outlet } from "../../../../dist/client/index.js";
import { tally } from "./tally-store.ts";

/**
 * A layout that shows server state, as the dashboard's header shows the account. It reads a cookie
 * that an action sets, and it sets a header and a cookie that the action's own must win over.
 */
export function loader({ request }: { request: Request }): unknown {
	tally.layoutRuns += 1;
	const theme = /(?:^|; )tally-theme=(\w+)/u.exec(request.headers.get("cookie") ?? "")?.[1];
	return data(
		{ count: tally.count, theme: theme ?? "light" },
		{
			status: 200,
			headers: { "x-tally": "layout", "set-cookie": "tally-who=layout; Path=/" },
		},
	);
}

export default function TallyLayout({
	loaderData,
}: {
	loaderData: { count: number; theme: string };
}): ReactNode {
	return (
		<section>
			<p id="tally-layout">Layout {loaderData.count}</p>
			<p id="tally-theme">{loaderData.theme}</p>
			<a href="/tally?other">Other tally</a>
			<Outlet />
		</section>
	);
}
