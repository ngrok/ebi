import type { ReactNode } from "react";

export { PageBoundary as ErrorBoundary } from "./boundary.tsx";

/** A client page with its own error boundary. Its `prefetch` throws, so it does not render. */
export default function Faulty(): ReactNode {
	return <b id="faulty">faulty</b>;
}
