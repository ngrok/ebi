import type { ReactNode } from "react";

export { PageBoundary as ErrorBoundary } from "./boundary.tsx";

/** Refuses each request. */
export function loader(): never {
	// oxlint-disable-next-line typescript/only-throw-error -- a loader throws a `Response` for its status.
	throw new Response(null, { status: 404 });
}

/** A page with its own error boundary, whose loader fails before the page renders. */
export default function Gone(): ReactNode {
	return <b id="gone">gone</b>;
}
