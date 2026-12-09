import { Suspense } from "react";
import type { ReactNode } from "react";

import { dynamic, isPrerendering } from "../../../../dist/server/index.js";

/**
 * A PPR page whose `headers` throws at build time, as it needs what only a request has. The build
 * must not fail, as no request is wrong, and the page stays in the sitemap.
 */
export function headers(): HeadersInit {
	if (isPrerendering()) {
		throw new Error("headers need a request");
	}
	return {};
}

async function Hole(): Promise<ReactNode> {
	await dynamic();
	return <p>Hole</p>;
}

export default function PprStrict(): ReactNode {
	return (
		<Suspense fallback={<p>Loading</p>}>
			<Hole />
		</Suspense>
	);
}
