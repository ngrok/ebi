"use client";
import type { ReactNode } from "react";

import { useFetcher } from "../../../../dist/compat/react-router.js";

/** A fetcher that reads the cookie, and one that runs the page's action. */
export function ViewVersionTools(): ReactNode {
	const reader = useFetcher<{ value: string }>();
	const writer = useFetcher();
	return (
		<>
			<button
				type="button"
				id="vv-load"
				onClick={() => {
					void reader.load("/view-version-read");
				}}
			>
				Read the cookie
			</button>
			<button
				type="button"
				id="vv-act"
				onClick={() => {
					writer.submit({});
				}}
			>
				Raise the version
			</button>
			<p id="vv-loaded">
				{reader.state} {reader.data?.value}
			</p>
		</>
	);
}
