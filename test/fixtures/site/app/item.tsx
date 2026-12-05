import { Suspense } from "react";
import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { dynamic } from "../../../../dist/server/index.js";
import { held } from "./item-gate.ts";

type Params = { id?: string };

/**
 * `?offer` gives a request other JSON-LD than the build's. Why a property that is not enumerable:
 * `JSON.stringify` does not show it, but the page renders it.
 */
export function meta({
	url,
	params,
	location,
}: {
	url: URL;
	params: Params;
	location: { pathname: string };
}): MetaDescriptor[] {
	return [
		// Why: each URL of the route gets its own tags in the one shell of the route.
		{ title: `${params.id} of the items` },
		{ tagName: "link", rel: "canonical", href: location.pathname },
		Object.defineProperty({}, "script:ld+json", {
			value: { offer: url.searchParams.get("offer") ?? "standard" },
		}),
	];
}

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
