"use client";
import type { ReactNode } from "react";

import { isRouteErrorResponse, useRouteError } from "../../../../dist/client/index.js";

function describe(error: unknown): string {
	return isRouteErrorResponse(error)
		? `${error.status} ${error.statusText}`
		: `error ${error instanceof Error ? error.message : String(error)}`;
}

/** The root layout's boundary renders the whole document, as in React Router. */
export function RootBoundary(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<title>Not here</title>
			</head>
			<body>
				<h1 id="root-error">{describe(useRouteError())}</h1>
			</body>
		</html>
	);
}

export function DocsBoundary(): ReactNode {
	return <p id="docs-error">{describe(useRouteError())}</p>;
}

export function TitledBoundary(): ReactNode {
	return <p id="titled-error">{describe(useRouteError())}</p>;
}

export function OwnBoundary(): ReactNode {
	return <p id="own-error">{describe(useRouteError())}</p>;
}

export function ShakyBoundary(): ReactNode {
	return <p id="shaky-error">{describe(useRouteError())}</p>;
}

export function FallbackBoundary(): ReactNode {
	return <p id="fallback-error">{describe(useRouteError())}</p>;
}
