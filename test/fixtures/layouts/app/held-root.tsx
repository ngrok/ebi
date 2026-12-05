import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { LateReader } from "./late-reader.tsx";

/** A root layout that reads its late query with no boundary, so its document waits for the query. */
export default function HeldRoot(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<link rel="icon" href="data:," />
			</head>
			<body>
				<LateReader />
				<Outlet />
			</body>
		</html>
	);
}
