import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { notFound } from "../../../../dist/server/index.js";

export { OwnBoundary as ErrorBoundary } from "./boundaries.tsx";

export function loader(): never {
	notFound();
}

/** Refuses each post, so the page shows the action's error. */
export function action(): never {
	// oxlint-disable-next-line typescript/only-throw-error -- an action throws a `Response` for its status.
	throw new Response("no", { status: 403 });
}

/**
 * The tags of the error page: `error` is what `useRouteError()` returns. The stylesheet link and the
 * JSON-LD entry have no place on an error page, because the route's element does not render.
 */
export function meta({
	loaderData,
	error,
}: {
	loaderData: unknown;
	error?: unknown;
}): MetaDescriptor[] {
	const status =
		typeof error === "object" && error != null && "status" in error ? String(error.status) : "none";
	return [
		{ title: `Titled ${status}` },
		{ name: "description", content: `No page, with data ${String(loaderData)}` },
		{ tagName: "link", rel: "stylesheet", href: "/titled-missing.css" },
		{ "script:ld+json": { "@type": "TitledMissing" } },
	];
}

export default function TitledMissing(): ReactNode {
	return <h1>Never</h1>;
}
