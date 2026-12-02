"use client";
import { useState } from "react";
import type { ReactNode } from "react";

/** Client state that HMR must keep. */
export function Counter({ id }: { id: string }): ReactNode {
	const [count, setCount] = useState(0);
	return (
		<button
			id={id}
			type="button"
			onClick={() => {
				setCount(count + 1);
			}}
		>
			count {count}
		</button>
	);
}
