"use client";

import type { ReactNode } from "react";

import { isRouteErrorResponse, useRouteError } from "../../../../dist/client/index.js";

/** The error boundary of a page. It shows the status of a thrown `Response`. */
export function PageBoundary(): ReactNode {
	const error = useRouteError();
	return <p id="page-error">{isRouteErrorResponse(error) ? String(error.status) : "error"}</p>;
}
