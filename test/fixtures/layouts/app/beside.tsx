import type { ReactNode } from "react";

import { BesideRead } from "./beside-read.tsx";

/**
 * Waits until the page's query started, or 1 s. Why: a check must tell a query that starts with the
 * loader from one that starts after it, with no measured time. The query waits for this loader in
 * the same way (see `besideQuery`).
 */
export async function loader(): Promise<null> {
	Reflect.set(globalThis, "besideLoader", true);
	const deadline = performance.now() + 1000;
	while (Reflect.get(globalThis, "besideQuery") !== true && performance.now() < deadline) {
		// oxlint-disable-next-line no-await-in-loop -- each turn waits for the query's flag.
		await new Promise((resolve) => {
			setTimeout(resolve, 5);
		});
	}
	Reflect.set(globalThis, "besideLoader", false);
	Reflect.set(globalThis, "besideQuery", false);
	return null;
}

/** A page with a loader and a query. */
export default function Beside(): ReactNode {
	return (
		<main>
			<h1>Beside</h1>
			<BesideRead />
		</main>
	);
}
