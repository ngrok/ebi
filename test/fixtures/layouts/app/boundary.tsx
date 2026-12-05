"use client";

import type { ReactNode } from "react";

import { isRouteErrorResponse, useRouteError } from "../../../../dist/client/index.js";

/** The error boundary of a page. It shows the status of a thrown `Response`. */
export function PageBoundary(): ReactNode {
	const error = useRouteError();
	return <p id="page-error">{isRouteErrorResponse(error) ? String(error.status) : "error"}</p>;
}

/** The error boundary of a layout. Why its own id: a check must tell it from the page's. */
export function LayoutBoundary(): ReactNode {
	const error = useRouteError();
	return <p id="layout-error">{isRouteErrorResponse(error) ? String(error.status) : "error"}</p>;
}
