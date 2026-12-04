import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** A layout under the frame whose `Outlet` passes no context. */
export default function CtxInner(): ReactNode {
	return <Outlet />;
}
