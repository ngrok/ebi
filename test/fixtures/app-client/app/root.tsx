import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

export const handle = { crumb: (): string => "Console" };

/** The document, as a client layout. React moves the title into the head. */
export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
			</head>
			<body>
				<title>Console</title>
				<Outlet />
			</body>
		</html>
	);
}
