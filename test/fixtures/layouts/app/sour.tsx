import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

export { LayoutBoundary as ErrorBoundary } from "./boundary.tsx";

/** A layout with its own error boundary. The `prefetch` of its route fails for each request. */
export default function Sour(): ReactNode {
	return <Outlet />;
}
