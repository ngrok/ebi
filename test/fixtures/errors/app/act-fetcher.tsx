"use client";
import type { ReactNode } from "react";

import { useFetcher } from "../../../../dist/compat/react-router.js";

/** A fetcher form that sends `kind` to `action`. `useFetcher` ships in the React Router compat module. */
export function FetcherForm({
	id,
	kind,
	action,
}: {
	id: string;
	kind: string;
	action?: string;
}): ReactNode {
	const fetcher = useFetcher();
	return (
		<fetcher.Form id={id} action={action}>
			<input type="hidden" name="kind" value={kind} />
			<button type="submit">Fetch</button>
		</fetcher.Form>
	);
}
