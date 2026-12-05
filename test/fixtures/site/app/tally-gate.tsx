"use client";
import { use } from "react";

type Gate = { count: number; promise: Promise<unknown> };

/** Suspends the commit of one count while a test holds its gate, as a slow chunk or `use()` does. */
export function TallyGate({ count }: { count: number }): null {
	const gate = Reflect.get(globalThis, "tallyGate") as Gate | undefined;
	if (gate?.count === count) {
		use(gate.promise);
	}
	return null;
}
