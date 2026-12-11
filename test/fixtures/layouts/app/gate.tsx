import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { notFound, redirect } from "../../../../dist/server/index.js";

export { ErrorBoundary, HydrateFallback } from "./gate-fallback.tsx";

/**
 * A session gate, as the dashboard's authn layout. It is `dynamic`: the build runs no loader here,
 * and each request runs it after the shell went out. Why the wait: a slow session fetch must not
 * hold back the shell.
 */
export async function loader({ request, url }: { request: Request; url: URL }): Promise<string> {
	await new Promise((resolve) => setTimeout(resolve, 400));
	// Why: a check must tell whether a query under the gate started before this loader ended.
	Reflect.set(globalThis, "gateLoads", Number(Reflect.get(globalThis, "gateLoads") ?? 0) + 1);
	if (url.searchParams.has("gone")) {
		throw notFound();
	}
	// A redirect with a cookie, which the shell's headers cannot carry.
	if (url.searchParams.has("cookie")) {
		throw new Response(null, {
			status: 302,
			headers: { location: "/bare", "set-cookie": "theme=blue" },
		});
	}
	const user = /(?:^|;\s*)user=(?<name>\w+)/u.exec(request.headers.get("cookie") ?? "")?.groups
		?.name;
	if (user == null) {
		throw redirect("/bare");
	}
	return user;
}

/**
 * The title of the gate's error page. A hole's error sets no tags, because the shell's head went out,
 * so only a document that waits for the loader, such as a bot's, gets it.
 */
export function meta({ error }: { error?: unknown }): MetaDescriptor[] {
	return error == null ? [] : [{ title: "Gate gone" }];
}

export default function Gate({ loaderData }: { loaderData: string }): ReactNode {
	return (
		<section id="gate">
			<p id="user">{loaderData}</p>
			<Outlet />
		</section>
	);
}
