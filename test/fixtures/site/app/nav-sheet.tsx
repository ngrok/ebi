"use client";
// A client component that resets its state on each navigation the way React's docs suggest and
// ngrok's primary navigation does: it compares the location with the one it stored, during render.
import { useState } from "react";
import type { ReactNode } from "react";

import { useLocation, useNavigate } from "../../../../dist/client/index.js";

export function NavSheet(): ReactNode {
	const location = useLocation();
	const [previous, setPrevious] = useState(location);
	const [navigations, setNavigations] = useState(0);
	if (location !== previous) {
		setPrevious(location);
		setNavigations(navigations + 1);
	}
	const navigate = useNavigate();
	return (
		<>
			<span id="navigations">{navigations}</span>{" "}
			{/* The `preventScrollReset` check of `navigate()`, as a filter or a tab does it. */}
			<button
				type="button"
				id="keep-scroll-navigate"
				onClick={() => {
					navigate("/pricing", { preventScrollReset: true });
				}}
			>
				Pricing, same offset
			</button>
			{/* The check that a replace that redirects stays a replace. */}
			<button
				type="button"
				id="replace-moved"
				onClick={() => {
					navigate("/moved", { replace: true });
				}}
			>
				Moved, in place
			</button>
			{/* The check that a replace that redirects to a document stays a replace. */}
			<button
				type="button"
				id="replace-leave"
				onClick={() => {
					navigate("/leave", { replace: true });
				}}
			>
				Leave, in place
			</button>
		</>
	);
}
