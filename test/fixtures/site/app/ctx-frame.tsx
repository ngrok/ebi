"use client";
// A client frame that passes state and a function to its child route through the outlet.
import { useState } from "react";
import type { ReactNode } from "react";

import { Outlet, useLocation } from "../../../../dist/client/index.js";

export type CtxValue = { count: number; bump: () => void; pathname: string };

export function CtxFrame(): ReactNode {
	const [count, setCount] = useState(0);
	const { pathname } = useLocation();
	const context: CtxValue = {
		count,
		pathname,
		bump: () => {
			setCount((value) => value + 1);
		},
	};
	return (
		<section>
			<a href="/ctx/state">State</a> <a href="/ctx/fail">Fail</a> <a href="/ctx/plain">Plain</a>
			{/* Why a plain outlet on one page: a click from it starts with no context. */}
			{pathname === "/ctx/plain" ? <Outlet /> : <Outlet context={context} />}
		</section>
	);
}
