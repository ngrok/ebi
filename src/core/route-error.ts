// What a route error boundary receives, in a form that crosses from the server to the browser. This
// module runs in each environment, so it imports only the core.
import { EbiError } from "./errors.js";

/** A route error as the payload carries it: a response (such as a 404), or an error. */
export type RouteErrorValue =
	| { kind: "response"; status: number; statusText: string; data?: unknown; location?: string }
	| { kind: "error"; message: string; stack?: string; digest?: string };

/** What `useRouteError()` returns for a thrown `Response` or `notFound()`. */
export type ErrorResponse = { status: number; statusText: string; data: unknown };

const DIGEST_PREFIX = "ebi:";

/** The digest prefix of a server error that the Flight render logged, so the SSR render does not log it again. */
export const SERVER_ERROR_DIGEST = "ebi-server-error:";

const statusTexts: Record<number, string> = {
	400: "Bad Request",
	401: "Unauthorized",
	403: "Forbidden",
	404: "Not Found",
	405: "Method Not Allowed",
	500: "Internal Server Error",
};

/** Whether a value is a `Response` that redirects. */
export function isRedirect(value: unknown): value is Response {
	return (
		value instanceof Response &&
		value.status >= 300 &&
		value.status < 400 &&
		value.headers.has("location")
	);
}

/**
 * The route error for a thrown value. A `Response` keeps its status. Other errors keep their message
 * and stack only in development, so a production page does not show server internals.
 *
 * @example
 * routeErrorOf(new Response(null, { status: 404 }), { dev: false }); // => { kind: "response", status: 404, statusText: "Not Found" }
 */
export function routeErrorOf(
	error: unknown,
	{ dev, data }: { dev: boolean; data?: unknown },
): RouteErrorValue {
	if (error instanceof Response) {
		const location = error.headers.get("location");
		return {
			kind: "response",
			status: error.status,
			statusText: error.statusText || (statusTexts[error.status] ?? ""),
			...(data != null && { data }),
			...(location != null && { location }),
		};
	}
	// Invalid search params are the visitor's mistake, so the page answers 400, not 500.
	if (error instanceof EbiError && error.code === "EBI_SEARCH_INVALID") {
		return {
			kind: "response",
			status: 400,
			statusText: "Bad Request",
			data: { issues: "issues" in error ? error.issues : [] },
		};
	}
	const digest =
		typeof error === "object" &&
		error != null &&
		"digest" in error &&
		typeof error.digest === "string"
			? error.digest
			: undefined;
	const decoded = digest == null ? undefined : decodeErrorDigest(digest);
	if (decoded != null) {
		return decoded;
	}
	if (!dev) {
		return { kind: "error", message: "Unexpected Server Error", ...(digest != null && { digest }) };
	}
	return error instanceof Error
		? {
				kind: "error",
				message: error.message,
				...(error.stack != null && { stack: error.stack }),
				...(digest != null && { digest }),
			}
		: { kind: "error", message: messageOf(error) };
}

/**
 * Whether a route error is a response, such as the 404 of `notFound()`, and not a thrown error. Why
 * here: a server route's `meta` calls it for its `error`, and a function of a `"use client"` module
 * does not run on the server.
 *
 * @example
 * isRouteErrorResponse({ status: 404, statusText: "Not Found", data: undefined }); // => true
 */
export function isRouteErrorResponse(error: unknown): error is ErrorResponse {
	return (
		typeof error === "object" &&
		error != null &&
		"status" in error &&
		typeof error.status === "number" &&
		"statusText" in error
	);
}

/**
 * The value that `useRouteError()` returns for a route error of the payload. A route's `meta` gets
 * the same value as its `error`.
 */
export function toRouteError(value: RouteErrorValue): unknown {
	if (value.kind === "response") {
		return { status: value.status, statusText: value.statusText, data: value.data };
	}
	const error = new Error(value.message);
	// Why a stack in each case: the stack of a new `Error` differs between the server and the browser.
	error.stack = value.stack ?? "";
	return Object.assign(error, value.digest == null ? {} : { digest: value.digest });
}

/** A thrown value as text. Why the fallback: `String()` throws for an object with no prototype. */
function messageOf(error: unknown): string {
	try {
		return String(error);
	} catch {
		return Object.prototype.toString.call(error);
	}
}

/** The HTTP status of a page that shows a route error. */
export function statusOf(error: RouteErrorValue): number {
	return error.kind === "response" ? error.status : 500;
}

/**
 * The digest that carries a response error through a Flight stream, or `undefined` for other errors.
 * Why a digest: React sends only the digest of a server error to the browser in production.
 */
export function errorDigest(error: unknown): string | undefined {
	if (!(error instanceof Response)) {
		return undefined;
	}
	return DIGEST_PREFIX + JSON.stringify(routeErrorOf(error, { dev: false }));
}

/** The response error in a digest from `errorDigest`, or `undefined`. */
export function decodeErrorDigest(digest: string): RouteErrorValue | undefined {
	if (!digest.startsWith(DIGEST_PREFIX)) {
		return undefined;
	}
	try {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `errorDigest` wrote this JSON from a `RouteErrorValue`.
		return JSON.parse(digest.slice(DIGEST_PREFIX.length)) as RouteErrorValue;
	} catch {
		return undefined;
	}
}
