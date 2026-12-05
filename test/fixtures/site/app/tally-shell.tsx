import { Suspense } from "react";
import type { ReactNode } from "react";

import { dynamic, request } from "../../../../dist/server/index.js";
import { TallyTools } from "./tally-tools.tsx";

/** The dynamic hole of a PPR shell: it reads the request. */
async function Region(): Promise<ReactNode> {
	await dynamic();
	return <p id="shell-region">Region {request().headers.get("x-region") ?? "none"}</p>;
}

/** A prerendered page with a hole and a revalidate button: a fill must not replace newer data. */
export default function TallyShell(): ReactNode {
	return (
		<>
			<h1>Shell</h1>
			<Suspense fallback={<p id="shell-region">Loading region</p>}>
				<Region />
			</Suspense>
			<TallyTools />
		</>
	);
}
