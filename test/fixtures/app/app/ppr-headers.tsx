import { writeFileSync } from "node:fs";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { dynamic, isPrerendering } from "../../../../dist/server/index.js";

/**
 * A PPR page in an app with no sitemap. The build must not call its `headers`, as only a sitemap
 * reads the answer. Why a file beside this chunk: the build can render in another thread, and the
 * next build empties its output.
 */
export function headers(): HeadersInit {
	if (isPrerendering()) {
		writeFileSync(new URL("ppr-headers-at-build", import.meta.url), "");
	}
	return {};
}

async function Hole(): Promise<ReactNode> {
	await dynamic();
	return <p>Hole</p>;
}

export default function PprHeaders(): ReactNode {
	return (
		<Suspense fallback={<p>Loading</p>}>
			<Hole />
		</Suspense>
	);
}
