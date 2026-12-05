"use client";
import type { ReactNode } from "react";

export { OwnBoundary as ErrorBoundary } from "./boundaries.tsx";

/** A client page with its own boundary: its search error renders that boundary. */
export default function FallbackClientOwn(): ReactNode {
	return <h1>Client page with a boundary</h1>;
}

/** A type export: the build still reads the module's run-time exports. */
export type Tab = string;
