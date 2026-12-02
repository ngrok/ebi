import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

export { RootBoundary as ErrorBoundary } from "./boundaries.tsx";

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
