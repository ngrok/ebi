"use client";
import { use } from "react";
import type { ReactNode } from "react";

import { useLocation } from "../../../../dist/client/index.js";

/** An uncontrolled input that reads nothing from the router. It suspends on `ebiNoteGate` when a test sets it. */
export function PlainNote(): ReactNode {
	const gate: unknown =
		typeof window === "undefined" ? undefined : Reflect.get(window, "ebiNoteGate");
	if (gate instanceof Promise) {
		use(gate);
	}
	return (
		<label>
			Note <input id="note" name="note" />
		</label>
	);
}

/** An uncontrolled input that reads the location. It suspends on the same gate. */
export function UrlNote(): ReactNode {
	const { pathname } = useLocation();
	const gate: unknown =
		typeof window === "undefined" ? undefined : Reflect.get(window, "ebiNoteGate");
	if (gate instanceof Promise) {
		use(gate);
	}
	return (
		<label>
			Note for {pathname} <input id="url-note" name="url-note" />
		</label>
	);
}
