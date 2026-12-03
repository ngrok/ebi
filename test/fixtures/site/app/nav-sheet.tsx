"use client";
// A client component that resets its state on each navigation the way React's docs suggest and
// ngrok's primary navigation does: it compares the location with the one it stored, during render.
import { useState } from "react";
import type { ReactNode } from "react";

import { useLocation } from "../../../../dist/client/index.js";

export function NavSheet(): ReactNode {
	const location = useLocation();
	const [previous, setPrevious] = useState(location);
	const [navigations, setNavigations] = useState(0);
	if (location !== previous) {
		setPrevious(location);
		setNavigations(navigations + 1);
	}
	return <span id="navigations">{navigations}</span>;
}
