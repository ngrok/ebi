"use client";
import { useState } from "react";
import type { ReactNode } from "react";

/** A client component in the MDX map: it hydrates, and the rest of the post stays on the server. */
export function Counter(): ReactNode {
	const [count, setCount] = useState(0);
	return (
		<button
			id="counter"
			type="button"
			onClick={() => {
				setCount((value) => value + 1);
			}}
		>
			count {count}
		</button>
	);
}
