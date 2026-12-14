"use client";
// A search box that writes its text into the URL as the visitor types, as the dashboard's filters do.
import type { ReactNode } from "react";

import { useLocation, useNavigate } from "../../../../dist/client/index.js";

export function SearchBox(): ReactNode {
	const navigate = useNavigate();
	const { search } = useLocation();
	return (
		<>
			{/* Why: a check waits for the commit of the search, not only for the address bar. */}
			<output id="query">{search}</output>
			<input
				id="search"
				aria-label="Search"
				onChange={(event) => {
					// Why `preventScrollReset`: it keeps the scroll and the focus, so the caret stays in the box.
					navigate(`?q=${encodeURIComponent(event.target.value)}`, {
						replace: true,
						preventScrollReset: true,
					});
				}}
			/>
		</>
	);
}
