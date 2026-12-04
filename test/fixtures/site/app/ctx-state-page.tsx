"use client";
import { useState } from "react";
import type { ReactNode } from "react";

import { useOutletContext } from "../../../../dist/client/index.js";
import type { CtxValue } from "./ctx-frame.tsx";

/** Keeps the outlet's pathname from its first render, so a check sees which page it mounted with. */
export default function CtxStatePage(): ReactNode {
	// Why `undefined` in the type: the frame passes no context on `/ctx/plain`.
	const pathname = useOutletContext<CtxValue | undefined>()?.pathname;
	const [initial] = useState(String(pathname));
	return (
		<>
			<p id="ctx-initial">{initial}</p>
			<input id="ctx-draft" aria-label="Draft" />
		</>
	);
}
