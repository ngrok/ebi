import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** A layout with no boundary whose loader fails with a plain error. */
export function loader(): never {
	throw new Error("the mid layout failed");
}

export default function FallbackMid(): ReactNode {
	return <Outlet />;
}
