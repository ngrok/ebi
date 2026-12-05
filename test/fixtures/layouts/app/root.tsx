import { useId } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** Why `useId`: the id that the browser hydrates must be the id in the shell's HTML. */
export default function Root(): ReactNode {
	const id = useId();
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<title>ebi layouts fixture</title>
				{/* Why: a browser asks for `/favicon.ico` otherwise, and the 404 is a console error. */}
				<link rel="icon" href="data:," />
			</head>
			<body>
				<p id="outer-id">{id}</p>
				<Outlet />
			</body>
		</html>
	);
}
