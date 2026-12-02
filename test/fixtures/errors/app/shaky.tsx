import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

export { ShakyBoundary as ErrorBoundary } from "./boundaries.tsx";

/** A layout whose component, not its loader, throws. Its page has a boundary of its own. */
export default async function Shaky(): Promise<ReactNode> {
	const ready = await Promise.resolve(false);
	if (!ready) {
		throw new Error("the layout failed");
	}
	return <Outlet />;
}
