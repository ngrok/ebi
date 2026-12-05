// A stand-in for an error tracker's server SDK. Only `handleError` imports it, so the client build
// must not hold its `SDK` text.
import type { HandleError } from "../../../../../dist/core/index.js";

const SDK = "ebi-tracker-sdk";

// Why a side effect on load: an SDK such as Sentry's starts when it loads, so the bundler keeps the
// module even when nothing reads its exports.
Reflect.set(globalThis, "ebiTracker", SDK);

/** What `handleError` got, for the `/handled` resource route. */
export const handled: unknown[] = [];

export const capture: HandleError = (error, { request, routeId, digest, params }) => {
	handled.push({
		message: error instanceof Error ? error.message : String(error),
		url: request.url,
		routeId,
		digest,
		params,
		sdk: SDK,
	});
};
