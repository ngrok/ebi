import type { ReactNode } from "react";

export { PageBoundary as ErrorBoundary } from "./boundary.tsx";

/** A client page with its own error boundary and no query. */
export default function Calm(): ReactNode {
	return <b id="calm">calm</b>;
}
