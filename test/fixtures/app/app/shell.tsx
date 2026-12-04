import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { data } from "../../../../dist/server/index.js";

/**
 * Why the title: a page under the shell replaces it, also when the page renders in the browser. Why
 * `?noindex`: the tags then differ from the build's, so the request must render this layout.
 */
export function meta({ url }: { url: URL }): MetaDescriptor[] {
	return [
		{ title: "Console" },
		{ name: "robots", content: url.searchParams.has("noindex") ? "noindex" : "index" },
	];
}

/** Rotates the session cookie of a signed-in request, as the dashboard's auth layout does. The prerender has no cookie, so it sets none. */
export async function loader({ request }: { request: Request }): Promise<unknown> {
	const cookie = request.headers.get("cookie") ?? "";
	// Why: a check needs a layout that lets a shared cache keep the page, as a public section does.
	if (cookie.includes("shared=1")) {
		return data(null, {
			headers: { "Cache-Control": "public, max-age=60", "Content-Type": "text/plain" },
		});
	}
	const session = /session=(\w+)/u.exec(cookie)?.[1];
	if (session != null) {
		// Why: a real auth layout awaits its session store, so a leaf's redirect is often faster.
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return session == null
		? null
		: data(null, { headers: { "Set-Cookie": `session=${session}x; Path=/; HttpOnly` } });
}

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
