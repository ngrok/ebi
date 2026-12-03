// Request-scoped state for server components (rsc environment only).
import { AsyncLocalStorage } from "node:async_hooks";

type Scope = {
	request: Request;
	/** Set while a build-time prerender runs. */
	prerender?: { dynamicReached: boolean; onDynamic: () => void };
};

export const scope = new AsyncLocalStorage<Scope>();

const never = new Promise<never>(() => {});

/**
 * Marks the rest of a server component as request-time. Await it before you read request data.
 * At build time it never resolves, so the nearest Suspense fallback goes into the static shell (PPR).
 *
 * @example
 * async function Usage() { await dynamic(); return <Numbers data={await getUsage(request())} />; }
 */
export async function dynamic(): Promise<void> {
	const s = scope.getStore();
	if (s?.prerender) {
		s.prerender.dynamicReached = true;
		s.prerender.onDynamic();
		return never;
	}
	return undefined;
}

/** The current request. Call it after `await dynamic()`. */
export function request(): Request {
	const s = scope.getStore();
	if (!s) {
		throw new Error("request() outside a request");
	}
	return s.request;
}

export function isPrerendering(): boolean {
	return scope.getStore()?.prerender != null;
}

export async function neverResolves<T>(): Promise<T> {
	const s = scope.getStore();
	if (s?.prerender) {
		s.prerender.dynamicReached = true;
		s.prerender.onDynamic();
	}
	return never;
}

/** Throw it from a loader or action to redirect. */
export function redirect(to: string, status = 302): Response {
	return new Response(null, { status, headers: { location: to } });
}

/**
 * Stops the render with a 404. Call it in a loader or a server component. The nearest route
 * `ErrorBoundary` renders, and `useRouteError()` returns `{ status: 404, statusText: "Not Found" }`.
 *
 * @example
 * const endpoint = await getEndpoint(params.id);
 * if (endpoint == null) notFound();
 */
export function notFound(): never {
	// oxlint-disable-next-line typescript/only-throw-error -- a thrown `Response` is a route error response, as in React Router.
	throw new Response(null, { status: 404, statusText: "Not Found" });
}
