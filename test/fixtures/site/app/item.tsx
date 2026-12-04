import { Suspense } from "react";
import type { ReactNode } from "react";

import { dynamic } from "../../../../dist/server/index.js";
import { held } from "./item-gate.ts";

type Params = { id?: string };

/** The dynamic hole: it reads the param, which the build does not have. */
async function Detail({ params }: { params: Params }): Promise<ReactNode> {
	await dynamic();
	if (params.id === "held") {
		await held();
	}
	return (
		<>
			{/* Why no `action`: the form posts to the URL of the document, as a form of a page often does. */}
			<form method="post">
				<button id="save">Save item {params.id}</button>
			</form>
			<p id="item">Item {params.id}</p>
		</>
	);
}

/** A prerendered page with a param: one shell for each URL, with the param in the hole. */
export default function Item({ params }: { params: Params }): ReactNode {
	return (
		<>
			<h1>Item</h1>
			{/* The check types here: a navigation to another item mounts the page again. */}
			<input id="note" aria-label="Note" />
			<a href="/items/1">One</a> <a href="/items/held">Held</a>
			<Suspense fallback={<p id="item">Loading item</p>}>
				<Detail params={params} />
			</Suspense>
		</>
	);
}
