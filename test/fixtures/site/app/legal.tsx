import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

const titles: Record<string, string> = { "/privacy": "Privacy Policy", "/tos": "Terms of Service" };

/** Reads the URL, so the layout needs `key: "page"`: one payload for each page. */
export function loader({ url }: { url: URL }): string {
	return titles[url.pathname] ?? "Legal";
}

export default function Legal({ loaderData }: { loaderData: string }): ReactNode {
	return (
		<article>
			<h1>{loaderData}</h1>
			<Outlet />
		</article>
	);
}
