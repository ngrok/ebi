// A typed link. It renders a plain `<a>`: the router enhances each same-origin link from document
// listeners, so a server component can render `Link` with no client code.
import type { ComponentProps, ReactNode } from "react";

import { buildHref } from "../core/href.js";
import type { HrefOptions, RoutePath } from "../core/href.js";

export type LinkProps<Path extends RoutePath> = Omit<ComponentProps<"a">, "href"> &
	HrefOptions<Path> & {
		/** The path pattern of the target page, such as `/endpoints/:endpointId`. */
		to: Path;
		/** Load the target as a document, with no client navigation. */
		reloadDocument?: boolean;
		/** Keep the scroll offset, such as for a tab or a filter that changes the URL of the page on screen. */
		preventScrollReset?: boolean;
		/** Show the target in a view transition of the document. See `useViewTransitionState`. */
		viewTransition?: boolean;
	};

/**
 * A link to a page of the route table. TypeScript checks the path, its params, and its search params.
 *
 * @example
 * <Link to="/endpoints/:endpointId" params={{ endpointId: endpoint.id }} search={{ tab: "logs" }}>Logs</Link>
 */
export function Link<const Path extends RoutePath>({
	to,
	params,
	search,
	hash,
	reloadDocument = false,
	preventScrollReset = false,
	viewTransition = false,
	...rest
}: LinkProps<Path>): ReactNode {
	const url = buildHref(to, { params, search, hash });
	return (
		<a
			href={url}
			data-reload={reloadDocument ? "" : undefined}
			data-keep-scroll={preventScrollReset ? "" : undefined}
			data-view-transition={viewTransition ? "" : undefined}
			{...rest}
		/>
	);
}
