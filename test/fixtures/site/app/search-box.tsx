"use client";
// A search box that writes its text into the URL as the visitor types, as the dashboard's filters do.
import type { ReactNode } from "react";

import { useNavigate } from "../../../../dist/client/index.js";

export function SearchBox(): ReactNode {
	const navigate = useNavigate();
	return (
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
	);
}
