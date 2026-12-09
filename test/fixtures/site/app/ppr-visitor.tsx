import { Suspense } from "react";
import type { ReactNode } from "react";

import { dynamic, request } from "../../../../dist/server/index.js";

/**
 * A PPR page whose `headers` hides it from one visitor only. The build cannot know that answer, so
 * the page stays in the sitemap, and the build does not fail.
 */
export function headers(): HeadersInit {
	return request().headers.has("x-preview") ? { "X-Robots-Tag": "noindex" } : {};
}

async function Hole(): Promise<ReactNode> {
	await dynamic();
	return <p>Hole</p>;
}

export default function PprVisitor(): ReactNode {
	return (
		<Suspense fallback={<p>Loading</p>}>
			<Hole />
		</Suspense>
	);
}
