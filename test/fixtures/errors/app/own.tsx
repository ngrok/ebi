import type { ReactNode } from "react";

export { OwnBoundary as ErrorBoundary } from "./boundaries.tsx";

export function loader(): never {
	throw new Error("own failure");
}

export default function Own(): ReactNode {
	return <h1>Never</h1>;
}
