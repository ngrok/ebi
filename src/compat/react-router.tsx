// A React Router-shaped module for code shared with React Router apps. An ebi app aliases
// `react-router` to it. Links and forms are plain HTML: the router enhances them from document
// listeners, so a server component can render them with no client code.
import type { ComponentProps, ReactNode } from "react";

import { matchPath as matchPattern, RELOAD_DOCUMENT_HEADER } from "../core/routes.js";
import type { Params } from "../core/routes.js";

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
	useParams,
	useRouteLoaderData,
	useSearchParams,
} from "../client/router.js";
export {
	//,
	isRouteErrorResponse,
	useRouteError,
} from "../client/route-error.js";
export type { UIMatch } from "../client/router.js";

type To = string | { pathname?: string; search?: string; hash?: string };

function withPrefix(value: string | undefined, prefix: string): string {
	if (value == null || value === "") {
		return "";
	}
	return value.startsWith(prefix) ? value : `${prefix}${value}`;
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
	// React Router props that ebi accepts and ignores: the router prefetches on intent and resets scroll itself.
	prefetch?: string;
	viewTransition?: boolean;
	replace?: boolean;
	preventScrollReset?: boolean;
	discover?: string;
	state?: unknown;
};

export function Link({
	to,
	reloadDocument = false,
	prefetch: _prefetch,
	viewTransition: _viewTransition,
	replace: _replace,
	preventScrollReset: _preventScrollReset,
	discover: _discover,
	state: _state,
	...rest
}: LinkProps): ReactNode {
	return <a href={createPath(to)} data-reload={reloadDocument ? "" : undefined} {...rest} />;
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

export function redirect(to: string, init: number | ResponseInit = 302): Response {
	const status = typeof init === "number" ? init : (init.status ?? 302);
	return new Response(null, { status, headers: { location: to } });
}

/** A redirect that the client follows with a document load, not a client navigation. */
export function redirectDocument(to: string, init: number | ResponseInit = 302): Response {
	const response = redirect(to, init);
	response.headers.set(RELOAD_DOCUMENT_HEADER, "true");
	return response;
}

/** React Router's `data()` wraps a value with headers; ebi sends loader data as is. */
export function data<T>(value: T): T {
	return value;
}

export function matchPath(
	pattern: string | { path: string; end?: boolean },
	pathname: string,
): { params: Params; pathname: string; pattern: string } | null {
	const path = typeof pattern === "string" ? pattern : pattern.path;
	const params = matchPattern(path, pathname);
	return params == null ? null : { params, pathname, pattern: path };
}

/** The document head and scripts: ebi renders them itself, so these render nothing. */
function Nothing(): null {
	return null;
}
export const Meta: () => null = Nothing;
export const Links: () => null = Nothing;
export const Scripts: () => null = Nothing;
export const ScrollRestoration: () => null = Nothing;

export function useBlocker(): { state: "unblocked"; proceed: undefined; reset: undefined } {
	return { state: "unblocked", proceed: undefined, reset: undefined };
}
