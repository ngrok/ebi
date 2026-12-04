import { MDXProvider } from "@mdx-js/react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
			</head>
			<body>
				<nav>
					<a href="/">Home</a> <a href="/post">Post</a>
				</nav>
				<main>
					{/* Why: an app can keep a provider from an MDX setup. In the rsc build it renders its children. */}
					<MDXProvider>
						<Outlet />
					</MDXProvider>
				</main>
			</body>
		</html>
	);
}
