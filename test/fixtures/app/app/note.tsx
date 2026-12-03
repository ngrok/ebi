"use client";
import { use } from "react";
import type { ReactNode } from "react";

import { useLocation } from "../../../../dist/client/index.js";

/**
 * An uncontrolled input that reads the router, so a navigation renders it again. A test can set
 * `ebiNoteGate` before the page loads: the note suspends on it, so its boundary stays dehydrated.
 */
export function Note(): ReactNode {
	const { pathname } = useLocation();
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
