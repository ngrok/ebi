"use client";
import type { ReactNode } from "react";

import { useRevalidator } from "../../../../dist/client/index.js";

export default function CollisionPage(): ReactNode {
	const { revalidate, state } = useRevalidator();
	return (
		<>
			<input id="collision-draft" aria-label="Draft" />
			<button
				type="button"
				id="collision-revalidate"
				onClick={() => {
					void revalidate();
				}}
			>
				Reload
			</button>
			<p id="collision-state">{state}</p>
		</>
	);
}
