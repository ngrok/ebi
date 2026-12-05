import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { HeadersArgs } from "../../../../dist/core/index.js";

export { FallbackBoundary as ErrorBoundary } from "./boundaries.tsx";

/** A layout whose boundary renders its page's error, with the page's error headers. */
export function headers({ errorHeaders }: HeadersArgs): HeadersInit {
	return { "x-view": "fallback", "x-cause": errorHeaders.get("x-cause") ?? "none" };
}

export default function Fallback(): ReactNode {
	return <Outlet />;
}
