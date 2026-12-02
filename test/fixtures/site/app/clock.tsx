"use client";
import { useState } from "react";
import type { ReactNode } from "react";

/** A client component that only the about page uses, so its chunk loads on the navigation. */
export function Clock(): ReactNode {
	const [ticks, setTicks] = useState(0);
	return (
		<button type="button" id="clock" onClick={() => setTicks(ticks + 1)}>
			Ticks: {ticks}
		</button>
	);
}
