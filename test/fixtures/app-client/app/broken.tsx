import type { ReactNode } from "react";

/** Throws in each render, on the server and in the browser. */
export default function Broken(): ReactNode {
	throw new Error("the page failed");
}
