import { Suspense } from "react";
import type { ReactNode } from "react";

import { dynamic, request } from "../../../../dist/server/index.js";

/** The dynamic hole: it reads the request, so the build leaves its fallback in the static shell. */
async function Region(): Promise<ReactNode> {
	await dynamic();
	return <p id="region">Prices for {request().headers.get("x-region") ?? "everywhere"}</p>;
}

export default function Pricing(): ReactNode {
	return (
		<>
			<h1>Pricing</h1>
			<Suspense fallback={<p id="region">Loading prices</p>}>
				<Region />
			</Suspense>
		</>
	);
}
