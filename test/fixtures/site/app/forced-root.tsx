import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { nonce } from "../../../../dist/server/index.js";

/** A root pinned to the dark theme, as mantle's `forceTheme` pins one. */
export default function ForcedRoot(): ReactNode {
	return (
		<html lang="en" className="dark" data-forced="dark">
			<head>
				<meta charSet="utf-8" />
				<title>ebi site fixture, dark</title>
				{/* Why: it stands in for mantle's flash script with `forceTheme`, which sets this property. */}
				<script nonce={nonce()}>
					{
						"document.documentElement.dataset.theme = 'dark'; document.documentElement.forcedTheme = 'dark';"
					}
				</script>
			</head>
			<body>
				<nav>
					<a href="/">Home</a> <a href="/about">About</a> <a href="/contact">Contact</a>{" "}
					<a href="/dark">Dark</a> <a href="/dark/live">Dark live</a>
				</nav>
				<main>
					<Outlet />
				</main>
			</body>
		</html>
	);
}
