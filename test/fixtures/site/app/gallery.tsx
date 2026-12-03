import { Suspense, ViewTransition } from "react";
import type { ReactNode } from "react";

import { dynamic, request } from "../../../../dist/server/index.js";

async function Viewer(): Promise<ReactNode> {
	await dynamic();
	return <p id="viewer">Viewer {request().headers.get("x-region") ?? "everywhere"}</p>;
}

/** Why: React reveals an image in a `ViewTransition` with a script in the shell, so the page gets no PPR shell. */
export default function Gallery(): ReactNode {
	return (
		<>
			<h1>Gallery</h1>
			<ViewTransition>
				<Suspense fallback={<p>Loading photo</p>}>
					<img src="/photo.png" alt="Photo" />
				</Suspense>
			</ViewTransition>
			<Suspense fallback={<p id="viewer">Loading viewer</p>}>
				<Viewer />
			</Suspense>
		</>
	);
}
