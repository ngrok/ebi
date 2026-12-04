"use client";
// Holds a page's client render after its data arrives, as a slow client module does. A test sets
// `globalThis.ebiHold` to a promise; with none, it renders nothing.
import { use } from "react";

export function Hold(): null {
	const held: unknown = Reflect.get(globalThis, "ebiHold");
	if (held instanceof Promise) {
		use(held);
	}
	return null;
}
