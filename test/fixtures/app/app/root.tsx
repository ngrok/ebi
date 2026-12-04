import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";

export function meta(): MetaDescriptor[] {
	return [{ title: "ebi app fixture" }];
}

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
			</head>
			<body>
				<Outlet />
			</body>
		</html>
	);
}
