import { useState } from "react";
import type { ReactNode } from "react";

export { OwnBoundary as ErrorBoundary } from "./boundaries.tsx";

export default function Client(): ReactNode {
	const [broken, setBroken] = useState(false);
	if (broken) {
		throw new Error("client failure");
	}
	return (
		<button
			id="break"
			type="button"
			onClick={() => {
				setBroken(true);
			}}
		>
			Break
		</button>
	);
}
