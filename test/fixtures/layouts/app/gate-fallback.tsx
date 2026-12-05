"use client";
import type { ReactNode } from "react";

/** What the PPR shell shows in place of the session gate. */
export function HydrateFallback(): ReactNode {
	return <p id="gate-fallback">Checking the session</p>;
}
