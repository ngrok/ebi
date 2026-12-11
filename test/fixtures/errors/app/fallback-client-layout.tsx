import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** A layout with no boundary above two client pages. */
export function headers(): HeadersInit {
	return { "x-view": "mid" };
}

export default function FallbackClientLayout(): ReactNode {
	return <Outlet />;
}
