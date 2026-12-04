import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<title>ebi held fixture</title>
			</head>
			<body>
				<Outlet />
			</body>
		</html>
	);
}
