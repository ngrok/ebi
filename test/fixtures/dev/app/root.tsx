import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { Counter } from "./counter.tsx";
import "./style.css";

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<title>ebi dev fixture</title>
			</head>
			<body>
				<nav>
					<a href="/">Home</a> <a href="/board">Board</a> <a href="/slow">Slow</a>
				</nav>
				<p id="layout-text">layout v1</p>
				<Counter id="layout-counter" />
				<Outlet />
			</body>
		</html>
	);
}
