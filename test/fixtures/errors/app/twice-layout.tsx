import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

// A layout whose `meta` throws: the error leaves the segment, not its boundary.
export function meta(): never {
	throw new Error("the layout meta failed");
}

export default function Twice(): ReactNode {
	return <Outlet />;
}
