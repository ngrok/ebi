import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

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
