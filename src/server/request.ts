// Request-scoped state for server components (rsc environment only).
import { AsyncLocalStorage } from "node:async_hooks";

import { EbiError } from "../core/errors.js";
import type { Match, Params } from "../core/routes.js";

export type Scope = {
	request: Request;
	/** The CSP nonce of the document, from the host. */
	nonce?: string | undefined;
	/** Gives the host each server error that ebi catches, such as app-server's `frameworkErrors`. */
	onError?: ((error: unknown) => void) | undefined;
	/** Each error that the request reported, with its digest, so each one goes out once. */
	reported?: Map<unknown, string | undefined>;
	/**
	 * The headers that each route's loader set, and the action's, by route id, for the routes'
	 * `headers`. `undefined` for a request that renders no document.
	 */
	routeHeaders?: {
		matches: readonly Match[];
		loader: Map<string, Headers>;
		action: Headers;
		error: Map<string, Headers>;
		/** Set when ebi rendered the document, so the routes' `headers` apply to it. */
		rendered?: boolean;
	};
	/** The route of each error that goes to the handler, for its report there. */
	failedRoutes?: Map<unknown, { routeId: string; params: Params }>;
	/** The status and headers that loaders and actions set with `data()`, for the response. */
	response?: { headers: Headers; status?: number };
	/** Set while a build-time prerender runs. `nonce` stands in for each request's nonce. */
	prerender?: {
		dynamicReached: boolean;
		/** A server component read `nonce()`, so its output holds the placeholder. */
		nonceRead?: boolean;
		/** The app read `isPrerendering()`, so its output can be for the build only. */
		prerenderingRead?: boolean;
		/** A `dynamic` route left its hole. Apart from `dynamicReached`: a request renders that hole itself. */
		holeReached?: boolean;
		nonce: string;
		failure?: EbiError | undefined;
		onDynamic: () => void;
	};
};

export const scope = new AsyncLocalStorage<Scope>();

/** The hole of a `dynamic` route in a prerender: as `dynamic()`, but the build knows that a request renders it. */
export async function routeHole(): Promise<never> {
	const s = scope.getStore();
	if (s?.prerender == null) {
		throw new Error("routeHole() outside a prerender");
	}
	s.prerender.holeReached = true;
	s.prerender.onDynamic();
	return new Promise<never>(() => {
		// Never settles: the build cuts off the render.
	});
}

/**
 * Marks the rest of a server component as request-time. Await it before you read request data.
 * At build time it never resolves, so the nearest Suspense fallback goes into the static shell (PPR).
 *
 * Why a new promise for each call at build time: a component that waits for a promise stays in
 * memory as long as the promise does. One promise for the module, which each call waits on, would
 * keep each component of the build that called `dynamic()`, with what it holds, until the build ends.
 *
 * @example
 * async function Usage() { await dynamic(); return <Numbers data={await getUsage(request())} />; }
 */
export async function dynamic(): Promise<void> {
	const s = scope.getStore();
	if (s?.prerender) {
		s.prerender.dynamicReached = true;
		s.prerender.onDynamic();
		return new Promise<never>(() => {
			// Never settles: the build cuts off the render.
		});
	}
	return undefined;
}

/**
 * The current request. Call it after `await dynamic()`. In a prerender it throws
 * `EBI_REQUEST_AT_BUILD`, and the build fails. Why: the build has no visitor, and a page that read
 * its cookies there would put one answer for every visitor into a static file.
 */
export function request(): Request {
	const s = scope.getStore();
	if (!s) {
		throw new Error("request() outside a request");
	}
	if (s.prerender != null) {
		failBuild(s.prerender, new EbiError({ code: "EBI_REQUEST_AT_BUILD" }));
	}
	return s.request;
}

/** Throws an error that fails the build. Why record it: the build fails even when the app catches the error. */
function failBuild(prerender: NonNullable<Scope["prerender"]>, error: EbiError): never {
	prerender.failure ??= error;
	throw error;
}

/**
 * The params for a loader when they are stand-ins of the build, not the values of a URL. A read of
 * a param throws `EBI_PRERENDER_PARAMS_LOADER`, and the build fails. Why: the loader would put the
 * result of a made-up value into the shell of each URL. Why accessors and no `Proxy`: a descriptor,
 * a log, and a copy of the params then show no made-up value. A write works as on a request: it
 * goes to `params` too, which `meta` and the component get.
 */
export function loaderParams(params: Params, routeId: string): Params {
	const prerender = scope.getStore()?.prerender;
	if (prerender == null) {
		return params;
	}
	const guarded: Params = {};
	for (const name of Object.keys(params)) {
		Object.defineProperty(guarded, name, {
			enumerable: true,
			configurable: true,
			get: () =>
				failBuild(
					prerender,
					new EbiError({ code: "EBI_PRERENDER_PARAMS_LOADER", detail: `route \`${routeId}\`` }),
				),
			// Why `this`: a write to an object that inherits from the params makes a property of that object.
			set(this: Params, value: string) {
				Object.defineProperty(this, name, {
					value,
					enumerable: true,
					configurable: true,
					writable: true,
				});
				if (this === guarded) {
					params[name] = value;
				}
			},
		});
	}
	return guarded;
}

/**
 * The CSP nonce of the document, for an inline script that a server component renders, such as a
 * theme script. `undefined` when the host sends no nonce. In a prerender it is a placeholder: each
 * request of a PPR shell fills in its own nonce, and a static page drops it, because app-server
 * trusts the inline scripts of a static page by their hashes.
 *
 * @example
 * <script nonce={nonce()}>{themeScript}</script>
 */
export function nonce(): string | undefined {
	const s = scope.getStore();
	if (s?.prerender == null) {
		return s?.nonce;
	}
	s.prerender.nonceRead = true;
	return s.prerender.nonce;
}

/**
 * Adds a status and headers to the current response. Each `Set-Cookie` is kept; for another header,
 * the last call wins, so a page's loader overrides its layout's. A prerender has no response to
 * add them to, so it throws `EBI_PRERENDER_HEADERS`.
 */
export function addResponseInit(
	init: { status?: number; headers?: HeadersInit },
	detail: string,
): void {
	const s = scope.getStore();
	const headers = new Headers(init.headers);
	if (s?.prerender != null) {
		if ([...headers.keys()].length > 0) {
			throw new EbiError({ code: "EBI_PRERENDER_HEADERS", detail });
		}
		return;
	}
	if (s?.response == null) {
		return;
	}
	for (const [name, value] of headers) {
		if (name !== "set-cookie") {
			s.response.headers.set(name, value);
		}
	}
	for (const cookie of headers.getSetCookie()) {
		s.response.headers.append("set-cookie", cookie);
	}
	if (init.status != null) {
		s.response.status = init.status;
	}
}

/**
 * Whether the build renders the page now. Why the build records the read: a layout that reads it
 * can render other output for a request, so no request takes that layout from the build.
 */
export function isPrerendering(): boolean {
	const prerender = scope.getStore()?.prerender;
	if (prerender == null) {
		return false;
	}
	prerender.prerenderingRead = true;
	return true;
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
