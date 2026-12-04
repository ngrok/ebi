"use client";
import type { ReactNode } from "react";

import { useOutlet, useOutletContext } from "../../../../dist/client/index.js";
import type { CtxValue } from "./ctx-frame.tsx";

/** Shows the outlet context that the failed route gets, and whether it sees a child route. */
export function CtxBoundary(): ReactNode {
	const context = useOutletContext<CtxValue | undefined>();
	return (
		<p id="ctx-boundary">
			{context?.pathname ?? "none"}|{useOutlet() == null ? "empty" : "child"}
		</p>
	);
}
