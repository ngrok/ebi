// A React Router-shaped module for code shared with React Router apps. An ebi app aliases
// `react-router` to it. Links and forms are plain HTML: the router enhances them from document
// listeners, so a server component can render them with no client code.
import { useMemo } from "react";
import type { ComponentProps, ReactNode } from "react";

import {
	useLocation,
	useViewTransitionState as useEbiViewTransitionState,
} from "../client/router.js";
import { decodePath, matchPath } from "./match.js";
import type { ParamParseKey, PathMatch, PathPattern } from "./match.js";

export { data } from "../core/data.js";
export {
	//,
	redirect,
	redirectDocument,
} from "./redirect.js";
export {
	//,
	matchPath,
	matchRoutes,
	parsePath,
} from "./match.js";
export type {
	//,
	Location,
	ParamParseKey,
	Params,
	ParsedPath,
	PathMatch,
	PathPattern,
	RouteMatch,
	RouteObject,
} from "./match.js";
export {
	Navigate,
	NavLink,
	Outlet,
	useActionData,
	useFetcher,
	useLoaderData,
	useLocation,
	useMatches,
	useNavigate,
	useNavigation,
	useOutlet,
	useOutletContext,
	useParams,
	useRevalidator,
	useRouteLoaderData,
	useSearchParams,
	useSubmit,
} from "../client/router.js";
export {
	//,
	isRouteErrorResponse,
	useRouteError,
} from "../client/route-error.js";
export { useBlocker } from "../client/blocker.js";
export type {
	//,
	Blocker,
	BlockerFunction,
} from "../client/blocker.js";
export type {
	//,
	Fetcher,
	JsonValue,
	SubmitOptions,
	SubmitTarget,
	UIMatch,
} from "../client/router.js";

type To = string | { pathname?: string; search?: string; hash?: string };

function withPrefix(value: string | undefined, prefix: string): string {
	if (value == null || value === "") {
		return "";
	}
	return value.startsWith(prefix) ? value : `${prefix}${value}`;
}

/** React Router's `useViewTransitionState`, which takes a path or a path object. */
export function useViewTransitionState(to: To): boolean {
	return useEbiViewTransitionState(createPath(to));
}

export function createPath(to: To): string {
	if (typeof to === "string") {
		return to;
	}
	return `${to.pathname ?? ""}${withPrefix(to.search, "?")}${withPrefix(to.hash, "#")}`;
}

/** Fills a route pattern with params. Optional params (`:id?`) with no value drop out. */
export function href(pattern: string, params: Record<string, string | number> = {}): string {
	const filled = pattern
		.split("/")
		.map((part) => {
			if (part === "*") {
				return String(params["*"] ?? "");
			}
			if (!part.startsWith(":")) {
				return part;
			}
			const value = params[part.slice(1).replace(/\?$/u, "")];
			return value == null ? "" : encodeURIComponent(String(value));
		})
		.filter((part, index) => index === 0 || part !== "")
		.join("/");
	return filled === "" ? "/" : filled;
}

type LinkProps = Omit<ComponentProps<"a">, "href"> & {
	to: To;
	reloadDocument?: boolean;
	preventScrollReset?: boolean;
	viewTransition?: boolean;
	// React Router props that ebi accepts and ignores: the router prefetches on intent.
	prefetch?: string;
	replace?: boolean;
	discover?: string;
	state?: unknown;
};

export function Link({
	to,
	reloadDocument = false,
	prefetch: _prefetch,
	viewTransition = false,
	replace: _replace,
	preventScrollReset = false,
	discover: _discover,
	state: _state,
	...rest
}: LinkProps): ReactNode {
	return (
		<a
			href={createPath(to)}
			data-reload={reloadDocument ? "" : undefined}
			data-keep-scroll={preventScrollReset ? "" : undefined}
			data-view-transition={viewTransition ? "" : undefined}
			{...rest}
		/>
	);
}

type FormProps = ComponentProps<"form"> & { navigate?: boolean; replace?: boolean };

export function Form({
	method = "get",
	navigate: _navigate,
	replace: _replace,
	...rest
}: FormProps): ReactNode {
	return <form method={method.toLowerCase()} {...rest} />;
}

/**
 * Matches the current pathname to a pattern, as React Router's `useMatch`. Returns `null` when it
 * does not match.
 *
 * @example
 * const onSettings = useMatch("/settings/*") != null;
 */
export function useMatch<Path extends string>(
	pattern: PathPattern<Path> | Path,
): PathMatch<ParamParseKey<Path>> | null {
	const { pathname } = useLocation();
	// Why the memo: React Router keeps one result while the pathname and pattern stay the same.
	return useMemo(() => matchPath(pattern, decodePath(pathname)), [pathname, pattern]);
}

/** The document head and scripts: ebi renders them itself, so these render nothing. */
function Nothing(): null {
	return null;
}
export const Meta: () => null = Nothing;
export const Links: () => null = Nothing;
export const Scripts: () => null = Nothing;
export const ScrollRestoration: () => null = Nothing;
