import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** Reads only the request, so the shared layout passes the URL guard. */
export function loader({ request }: { request: Request }): string | null {
	return request.headers.get("cookie");
}

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<title>ebi site fixture</title>
			</head>
			<body>
				<nav>
					<a href="/">Home</a> <a href="/about">About</a> <a href="/pricing">Pricing</a>{" "}
					<a href="/contact">Contact</a> <a href="/privacy">Privacy</a> <a href="/tos">Terms</a>
				</nav>
				<main>
					<Outlet />
				</main>
			</body>
		</html>
	);
}
