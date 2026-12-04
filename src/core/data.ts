// Loader and action data with a status and response headers. This module runs in each environment,
// so the `react-router` compat module returns the same value as `@ngrok/ebi/server`.

const DATA = Symbol.for("ebi.data");

/** What `data()` returns: a loader's or action's value, with the status and headers of the response. */
export type DataWithResponseInit<T> = {
	readonly [DATA]: true;
	readonly data: T;
	readonly init: { status?: number; headers?: HeadersInit };
};

/**
 * Returns loader or action data with a status and response headers, such as a rotated session
 * cookie. The page gets `value` as its loader data. Each `Set-Cookie` goes out, and a response
 * that sets a cookie gets `Cache-Control: private, no-store`. A prerendered route cannot set
 * headers: the build fails with `EBI_PRERENDER_HEADERS`.
 *
 * @example
 * return data(user, { headers: { "Set-Cookie": session.serialize() } });
 */
export function data<T>(
	value: T,
	init: number | { status?: number; headers?: HeadersInit } = {},
): DataWithResponseInit<T> {
	return { [DATA]: true, data: value, init: typeof init === "number" ? { status: init } : init };
}

/** Whether a value is the return of `data()`. */
export function isData(value: unknown): value is DataWithResponseInit<unknown> {
	return typeof value === "object" && value != null && DATA in value;
}
