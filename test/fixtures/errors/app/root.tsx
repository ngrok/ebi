import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { redirect } from "../../../../dist/server/index.js";

export { RootBoundary as ErrorBoundary } from "./boundaries.tsx";

/** The object form of `headers`, as React Router takes it. A 404 page gets it too. */
export const headers = { "x-layout": "root" };

/** Sends each URL under `/private` to the docs, as a sign-in check would. */
export function loader({ url }: { url: URL }): Response | null {
	return url.pathname.startsWith("/private") ? redirect("/docs") : null;
}

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<title>ebi errors fixture</title>
			</head>
			<body>
				<nav>
					<a href="/docs">Docs</a> <a href="/docs/missing">Missing</a>{" "}
					<a href="/docs/broken">Broken</a> <a href="/docs/own">Own</a>{" "}
					<a href="/docs/gone">Gone</a> <a href="/docs/old">Old</a>{" "}
					<a href="/docs/client">Client</a> <a href="/legacy">Legacy</a> <a href="/shaky">Shaky</a>{" "}
					<a href="/nope">Nope</a>
				</nav>
				<Outlet />
			</body>
		</html>
	);
}
