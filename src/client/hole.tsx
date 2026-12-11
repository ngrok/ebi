"use client";
// The client parts of `dynamic` routes. Why a module of its own: the router loads it with `import()`
// only for a segment of a `dynamic` route, and an app with no `dynamic` route drops that import (see
// `EBI_DYNAMIC_ROUTES`), so it ships none of this.
import { use, useEffect } from "react";
import type { ReactNode } from "react";

import type { BuiltPage, Payload, RouteQueries, Segment } from "../core/routes.js";
import { isRouteErrorResponse } from "../core/route-error.js";
import { RouteErrorBoundary, useRouteError } from "./route-error.js";
import { loadDocument, useNavigate } from "./router.js";

/** Never settles: the server render of the build's segment of a `dynamic` route waits at it. */
const never = new Promise<never>(() => {
	// The build cuts off the HTML render.
});

/**
 * The content of a `dynamic` segment, inside the router's Suspense boundary with its fallback. In a
 * prerender the build's segment waits here, so the PPR shell holds the fallback, and a request
 * renders the whole segment anew in its place. A redirect after the shell renders `HoleRedirect`.
 */
export function HoleSlot({
	dynamic,
	children,
}: {
	dynamic: NonNullable<Segment["dynamic"]>;
	children: ReactNode;
}): ReactNode {
	if (dynamic.pending === true) {
		use(never);
	}
	const { redirect } = dynamic;
	if (redirect != null) {
		return <HoleRedirect to={redirect.to} reload={redirect.reload} />;
	}
	// Why: with no route boundary in the hole, an error that the render throws stays in the hole too.
	return dynamic.errorPage === true ? (
		<RouteErrorBoundary fallback={HoleError} resetKey={dynamic}>
			{children}
		</RouteErrorBoundary>
	) : (
		children
	);
}

/**
 * The segment of a `dynamic` route whose loader redirected after the PPR shell went out. With JS, the
 * router follows the redirect, with a document load for `reload` or another origin. With no JS, the
 * `<meta>` in `<noscript>` does: the parser reads it only when scripts are off.
 */
function HoleRedirect({ to, reload }: { to: string; reload: boolean }): ReactNode {
	const navigate = useNavigate();
	useEffect(() => {
		// Why `loadDocument`: it refuses a script URL, and it loads the page also for a new fragment only.
		if (reload || new URL(to, location.href).origin !== location.origin) {
			loadDocument(to, { replace: true });
		} else {
			navigate(to, { replace: true });
		}
	}, [navigate, to, reload]);
	return (
		<noscript>
			<meta httpEquiv="refresh" content={`0;url=${to}`} />
		</noscript>
	);
}

/**
 * The error of a `dynamic` segment with no route boundary from the outermost hole down. Why not
 * ebi's error page: a request resumes only the holes, so the error renders in the hole's place.
 */
export function HoleError(): ReactNode {
	const error = useRouteError();
	return (
		<h1>
			{isRouteErrorResponse(error)
				? `${String(error.status)} ${error.statusText}`
				: "Unexpected Application Error"}
		</h1>
	);
}

/**
 * The payload of a document with holes: the build's segments, with the request's segment at each
 * place in `page.holes`. The build's server page keeps its output, with the request's key.
 */
export function holePayload({
	built,
	page,
	queries,
	holes,
}: {
	built: Payload;
	page: BuiltPage;
	queries: RouteQueries[] | null;
	holes: readonly Segment[];
}): Payload {
	const { leaf, key, url, heads } = page;
	const last = built.segments.length - 1;
	return {
		...built,
		segments: built.segments.map((segment, index) => {
			const hole = holes[page.holes?.indexOf(index) ?? -1];
			if (hole != null) {
				return hole;
			}
			if (index !== last) {
				// Why a write to the segment: this document alone holds the decoded value.
				if (heads != null) {
					segment.head = heads[index] ?? undefined;
				}
				return segment;
			}
			// Why no element for a client page: the segment component renders it from its module.
			return page.client === true ? { id: leaf.id, key, element: null } : { ...segment, key };
		}),
		leaf,
		url,
		queries,
	};
}
