"use client";
import { useState } from "react";
import type { ReactNode } from "react";

import { useRevalidator } from "../../../../dist/client/index.js";

/** A revalidate button that shows its state and whether its promise settled. */
export function Reload(): ReactNode {
	const { revalidate, state } = useRevalidator();
	const [settled, setSettled] = useState(false);
	return (
		<>
			<button
				type="button"
				id="reload"
				onClick={() => {
					void revalidate().then(() => {
						setSettled(true);
						return null;
					});
				}}
			>
				Reload
			</button>
			<p id="reload-state">
				{state} {settled ? "settled" : "waiting"}
			</p>
		</>
	);
}
