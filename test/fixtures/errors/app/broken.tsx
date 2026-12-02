import type { ReactNode } from "react";

export function loader(): never {
	throw new Error("the docs database is down");
}

export default function Broken(): ReactNode {
	return <h1>Never</h1>;
}
