"use client";
import { use, useEffect } from "react";
import type { ReactNode } from "react";

import { useLocation } from "../../../../dist/client/index.js";

/**
 * An uncontrolled input that reads the router, so a navigation renders it again. A test can set
 * `ebiNoteGate` before the page loads: the note suspends on it, so its boundary stays dehydrated.
 */
export function Note(): ReactNode {
	const location = useLocation();
	const { pathname } = location;
	// Counts the effects that run for a new location object, so a check can see a repeat.
	useEffect(() => {
		Reflect.set(
			globalThis,
			"ebiLocationEffects",
			Number(Reflect.get(globalThis, "ebiLocationEffects") ?? 0) + 1,
		);
	}, [location]);
	const gate: unknown =
		typeof window === "undefined" ? undefined : Reflect.get(window, "ebiNoteGate");
	if (gate instanceof Promise) {
		use(gate);
	}
	return (
		<label>
			Note for {pathname} <input id="note" name="note" />
		</label>
	);
}
