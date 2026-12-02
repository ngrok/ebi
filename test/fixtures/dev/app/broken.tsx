import type { ReactNode } from "react";

export function loader(): string {
	throw new Error("the loader is broken");
}

export default function Broken(): ReactNode {
	return <h1 id="fixed">fixed</h1>;
}
