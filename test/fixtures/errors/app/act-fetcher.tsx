"use client";
import type { ReactNode } from "react";

import { useFetcher } from "../../../../dist/compat/react-router.js";

/** A fetcher form whose action throws a 403. `useFetcher` ships in the React Router compat module. */
export function FetcherForm(): ReactNode {
	const fetcher = useFetcher();
	return (
		<fetcher.Form id="fetcher">
			<input type="hidden" name="kind" value="forbidden" />
			<button type="submit">Fetch</button>
		</fetcher.Form>
	);
}
