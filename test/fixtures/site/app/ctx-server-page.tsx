"use client";
import type { ReactNode } from "react";

import { useOutletContext } from "../../../../dist/client/index.js";

export default function CtxServerPage(): ReactNode {
	const { from, at } = useOutletContext<{ from: string; at: Date }>();
	return (
		<p id="server-context">
			{from} {at.toISOString()}
		</p>
	);
}
