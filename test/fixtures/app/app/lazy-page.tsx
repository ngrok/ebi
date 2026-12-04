import { lazy } from "react";
import type { ComponentType, ReactNode } from "react";

/** The test sets this gate before the hover, and opens it after the click. */
declare global {
	var ebiGate: Promise<{ default: ComponentType }> | undefined;
}

const Child = lazy(
	async () => globalThis.ebiGate ?? { default: (): ReactNode => <p id="lazy-child">Lazy child</p> },
);

/** A client route whose module is loaded while a `lazy` child is still pending. */
export default function LazyPage(): ReactNode {
	return (
		<>
			<h1 id="lazy-page">Lazy</h1>
			<Child />
		</>
	);
}
