"use client";
import type { ReactNode } from "react";

import { isRouteErrorResponse, useRouteError } from "../../../../dist/client/index.js";

/** What the PPR shell shows in place of the session gate. */
export function HydrateFallback(): ReactNode {
	return <p id="gate-fallback">Checking the session</p>;
}

/** Why a boundary on the gate: a request must resume the shell's hole with it, on a success too. */
export function ErrorBoundary(): ReactNode {
	const error = useRouteError();
	return <p id="gate-error">{isRouteErrorResponse(error) ? error.status : "error"}</p>;
}
