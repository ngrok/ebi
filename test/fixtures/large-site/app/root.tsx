import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { posts } from "../posts.ts";

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<title>ebi large site fixture</title>
			</head>
			<body>
				<nav>
					<a href="/">Home</a>{" "}
					{posts.slice(0, 5).map((path) => (
						<a key={path} href={path}>
							{path}
						</a>
					))}
				</nav>
				<main>
					<Outlet />
				</main>
			</body>
		</html>
	);
}
