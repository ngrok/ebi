import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { nonce } from "../../../../dist/server/index.js";
import { NavSheet } from "./nav-sheet.tsx";

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<title>ebi site fixture</title>
				{/* Why: it stands in for mantle's theme script, which takes `nonce()` in a root layout. It
				 clears the forced theme, as mantle's script must on each run. */}
				<script nonce={nonce()}>
					{
						"document.documentElement.dataset.theme = 'light'; document.documentElement.forcedTheme = null;"
					}
				</script>
			</head>
			<body>
				<nav>
					<a href="/">Home</a> <a href="/about">About</a> <a href="/pricing">Pricing</a>{" "}
					<a href="/contact">Contact</a> <a href="/dark">Dark</a> <a href="/dark/live">Dark live</a>{" "}
					<NavSheet />
				</nav>
				<main>
					<Outlet />
				</main>
			</body>
		</html>
	);
}
