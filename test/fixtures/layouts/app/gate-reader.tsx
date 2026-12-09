"use client";
import type { ReactNode } from "react";

import { useRouteLoaderData } from "../../../../dist/compat/react-router.js";

/**
 * Reads the `dynamic` gate's loader data from above the gate, as a breadcrumb in the shell would.
 * The shell renders it with no such data, so hydration must give the same `none`.
 */
export function GateReader(): ReactNode {
	return <p id="gate-reader">{useRouteLoaderData<string>("gate") ?? "none"}</p>;
}
