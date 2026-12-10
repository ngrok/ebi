import { Suspense } from "react";
import type { ReactNode } from "react";

import { dynamic } from "../../../../dist/server/index.js";

/** A PPR page that asks not to be indexed with a `headers` function that reads no request. */
export function headers(): HeadersInit {
	return { "X-Robots-Tag": "noindex" };
}

async function Hole(): Promise<ReactNode> {
	await dynamic();
	return <p>Hole</p>;
}

export default function HiddenPpr(): ReactNode {
	return (
		<Suspense fallback={<p>Loading</p>}>
			<Hole />
		</Suspense>
	);
}
