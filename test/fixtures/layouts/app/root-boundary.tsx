"use client";

import type { ReactNode } from "react";

/** The error boundary of a root layout. It renders the document, as the layout does. */
export function RootBoundary(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<link rel="icon" href="data:," />
			</head>
			<body>
				<p id="root-error">failed</p>
			</body>
		</html>
	);
}
