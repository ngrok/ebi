"use client";
import type { ReactNode } from "react";

import { useOutlet, useOutletContext } from "../../../../dist/client/index.js";
import type { CtxValue } from "./ctx-frame.tsx";

export default function CtxPage(): ReactNode {
	const { count, bump } = useOutletContext<CtxValue>();
	return (
		<>
			<button type="button" id="bump" onClick={bump}>
				Count {count}
			</button>
			{/* Why: a page has no child route, so its outlet is empty. */}
			{useOutlet() == null ? <p id="no-child">No child</p> : null}
		</>
	);
}
