"use client";
// Route error boundaries: what `useRouteError()` returns, where a route error renders, and the page
// that ebi renders when no route has an `ErrorBoundary`.
import { Component, createContext, useContext } from "react";
import type { ComponentType, ReactNode } from "react";

import { overlayMessage } from "../core/errors.js";
import { decodeErrorDigest } from "../core/route-error.js";
import type { ErrorResponse, RouteErrorValue } from "../core/route-error.js";
import type { Segment } from "../core/routes.js";

const RouteErrorContext = createContext<unknown>(null);

/**
 * The error that the nearest route `ErrorBoundary` renders for. A thrown `Response` or `notFound()`
 * gives `{ status, statusText, data }`; check it with `isRouteErrorResponse`. Other values are errors.
 *
 * @example
 * export function ErrorBoundary() {
 *   const error = useRouteError();
 *   return isRouteErrorResponse(error) ? <h1>{error.status}</h1> : <h1>Something went wrong</h1>;
 * }
 */
export function useRouteError(): unknown {
	return useContext(RouteErrorContext);
}

/** Whether a route error is a response, such as the 404 of `notFound()`, and not a thrown error. */
export function isRouteErrorResponse(error: unknown): error is ErrorResponse {
	return (
		typeof error === "object" &&
		error != null &&
		"status" in error &&
		typeof error.status === "number" &&
		"statusText" in error
	);
}

/** The value that `useRouteError()` returns for a route error of the payload. */
export function toRouteError(value: RouteErrorValue): unknown {
	if (value.kind === "response") {
		return { status: value.status, statusText: value.statusText, data: value.data };
	}
	const error = new Error(value.message);
	// Why a stack in each case: the stack of a new `Error` differs between the server and the browser.
	error.stack = value.stack ?? "";
	return Object.assign(error, value.digest == null ? {} : { digest: value.digest });
}

/** The value that `useRouteError()` returns for an error that a component threw in the browser. */
function fromThrown(error: unknown): unknown {
	const digest =
		typeof error === "object" &&
		error != null &&
		"digest" in error &&
		typeof error.digest === "string"
			? error.digest
			: undefined;
	const decoded = digest == null ? undefined : decodeErrorDigest(digest);
	return decoded == null ? error : toRouteError(decoded);
}

/**
 * Gives a route error to the boundary under it. Why the robots tag: an error page must not reach a
 * search index, even when its status went out as 200 before a streamed hole failed. React moves the
 * tag into the document head.
 */
function WithRouteError({ value, children }: { value: unknown; children: ReactNode }): ReactNode {
	return (
		<RouteErrorContext value={value}>
			<meta name="robots" content="noindex" />
			{children}
		</RouteErrorContext>
	);
}

/** Where a payload's route error renders: the error, and the nearest boundary and its depth (-1: none). */
export type ErrorPlan = { error: RouteErrorValue; depth: number; boundary: unknown };

export function errorPlan(
	segments: readonly Segment[],
	boundaryOf: (segment: Segment) => unknown,
): ErrorPlan | undefined {
	const index = segments.findIndex((segment) => segment.error != null);
	const error = segments[index]?.error;
	if (error == null) {
		return undefined;
	}
	// Why: a request resumes a `dynamic` segment's Suspense boundary, and each element above it is the
	// build's. So an error in or under that segment renders in its place, with the nearest boundary.
	const hole = segments.findLastIndex(
		(segment, depth) => depth <= index && segment.dynamic != null,
	);
	for (let depth = index; depth >= 0; depth--) {
		const segment = segments[depth];
		const boundary = segment == null ? undefined : boundaryOf(segment);
		if (boundary != null) {
			return { error, depth: hole === -1 || depth >= hole ? depth : hole, boundary };
		}
	}
	return hole === -1
		? { error, depth: -1, boundary: undefined }
		: { error, depth: hole, boundary: DefaultErrorContent };
}

/** A route's `ErrorBoundary` with the error it renders for. */
export function RenderBoundary({
	boundary,
	error,
}: {
	boundary: unknown;
	error: RouteErrorValue;
}): ReactNode {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Flight decodes the client reference to the component.
	const Boundary = boundary as ComponentType;
	return (
		<WithRouteError value={toRouteError(error)}>
			<Boundary />
		</WithRouteError>
	);
}

type BoundaryProps = {
	fallback: ComponentType | undefined;
	resetKey: unknown;
	children: ReactNode;
	/** Renders beside the fallback, such as a mark that tells the router which route it replaces. */
	mark?: ReactNode;
};
type BoundaryState = { error: { value: unknown; resetKey: unknown } | null };

/** The reset key of an error that `getDerivedStateFromProps` has not seen yet. */
const UNSET = Symbol("unset");

/**
 * Catches an error that a route throws in the browser, such as a failed query or an error in a server
 * component, and renders the route's `ErrorBoundary`. A new `resetKey`, such as after a navigation, clears the error.
 */
export class RouteErrorBoundary extends Component<BoundaryProps, BoundaryState> {
	public override state: BoundaryState = { error: null };

	public static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
		return { error: { value: fromThrown(error), resetKey: UNSET } };
	}

	public static getDerivedStateFromProps(
		props: BoundaryProps,
		state: BoundaryState,
	): Partial<BoundaryState> | null {
		if (state.error == null) {
			return null;
		}
		if (state.error.resetKey === UNSET) {
			return { error: { ...state.error, resetKey: props.resetKey } };
		}
		return state.error.resetKey === props.resetKey ? null : { error: null };
	}

	public override render(): ReactNode {
		const { error } = this.state;
		if (error == null) {
			return this.props.children;
		}
		const Fallback = this.props.fallback ?? DefaultErrorPage;
		return (
			<WithRouteError value={error.value}>
				{this.props.mark}
				<Fallback />
			</WithRouteError>
		);
	}
}

/** The page that ebi renders for a route error when no route on the page has an `ErrorBoundary`. */
export function DefaultErrorPage(): ReactNode {
	const error = useRouteError();
	const title = isRouteErrorResponse(error)
		? `${error.status} ${error.statusText}`
		: "Unexpected Application Error";
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>{title}</title>
			</head>
			<body style={{ fontFamily: "system-ui, sans-serif", margin: "4rem auto", maxWidth: "48rem" }}>
				<DefaultErrorContent />
			</body>
		</html>
	);
}

/** The body of ebi's error page, for an error in a `dynamic` segment with no route boundary above it. */
function DefaultErrorContent(): ReactNode {
	const error = useRouteError();
	const title = isRouteErrorResponse(error)
		? `${error.status} ${error.statusText}`
		: "Unexpected Application Error";
	// Why `overlayMessage`: a browser `EbiError` has no cause or fix in its message. Only development
	// loads the catalog; the production build drops this branch and the catalog with it.
	const detail =
		error instanceof Error && import.meta.env.DEV
			? `${overlayMessage(error.message)}\n\n${error.stack ?? ""}`
			: null;
	return (
		<>
			<h1>{title}</h1>
			{detail == null ? null : <pre style={{ whiteSpace: "pre-wrap" }}>{detail}</pre>}
		</>
	);
}

/** Renders the default error page for a route error of the payload. */
export function RenderDefault({ error }: { error: RouteErrorValue }): ReactNode {
	return (
		<WithRouteError value={toRouteError(error)}>
			<DefaultErrorPage />
		</WithRouteError>
	);
}
