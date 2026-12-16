import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { SunkReader } from "./sunk-reader.tsx";

export { RootBoundary as ErrorBoundary } from "./root-boundary.tsx";

/** A root layout whose query fails after its budget. Its error boundary renders the document. */
export default function SunkRoot(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<link rel="icon" href="data:," />
			</head>
			<body>
				<SunkReader />
				<Outlet />
			</body>
		</html>
	);
}
