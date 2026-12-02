import type { ReactNode } from "react";

import { notFound } from "../../../../dist/server/index.js";

/** A server component that finds no data, with no loader. */
export default async function Gone(): Promise<ReactNode> {
	const found = await Promise.resolve(null);
	if (found == null) {
		notFound();
	}
	return <h1>Never</h1>;
}
