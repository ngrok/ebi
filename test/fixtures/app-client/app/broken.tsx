import type { ReactNode } from "react";

/** Throws in each render, on the server and in the browser, until the shell's retry sets the flag. */
export default function Broken(): ReactNode {
	if (Reflect.get(globalThis, "brokenFixed") !== true) {
		throw new Error("the page failed");
	}
	return <h1 id="fixed">Fixed</h1>;
}
