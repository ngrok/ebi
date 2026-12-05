import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { LatePlain, LateReader } from "./late-reader.tsx";

/**
 * A root layout that declares a query, which misses its budget. No boundary can be above a root, so
 * its document waits for the query, and each reader renders with the data.
 */
export default function SlowRoot(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<link rel="icon" href="data:," />
			</head>
			<body>
				<Suspense fallback={<p id="late-loading">Loading</p>}>
					<LateReader />
				</Suspense>
				<LatePlain />
				<Outlet />
			</body>
		</html>
	);
}
