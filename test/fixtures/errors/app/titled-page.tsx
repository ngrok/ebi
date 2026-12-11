import type { ReactNode } from "react";

import { Link } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** Fails for `/titled/bubble`. The module has no boundary, so the layout's boundary renders the error. */
export function loader({ url }: { url: URL }): { name: string } {
	if (url.pathname.endsWith("/bubble")) {
		throw new Error("the title store is down");
	}
	return { name: url.pathname.endsWith("/render") ? "Render" : "Home" };
}

export function meta({
	loaderData,
	error,
}: {
	loaderData: { name: string } | undefined;
	error?: unknown;
}): MetaDescriptor[] {
	if (error != null) {
		return [{ title: `Failed: ${error instanceof Error ? error.message : "a response"}` }];
	}
	return [{ title: `Titled ${loaderData?.name ?? ""}` }];
}

/** Throws in its render for `/titled/render`: its `meta` ran with no error before that. */
export default function TitledPage({ loaderData }: { loaderData: { name: string } }): ReactNode {
	if (loaderData.name === "Render") {
		throw new Error("the title page cannot render");
	}
	return (
		<>
			<h1 id="titled-home">Titled {loaderData.name}</h1>
			<Link id="to-titled-missing" to="/titled/missing">
				Missing
			</Link>
			{/* Why `/docs`: its route has no action, so the server answers a raw 405. */}
			<form method="post" id="titled-no-action" action="/docs">
				<button type="submit">Nowhere</button>
			</form>
		</>
	);
}
