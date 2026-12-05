import type { HandleError } from "../../../../dist/core/index.js";

/** What `handleError` got, for the `/handled` resource route. */
export const handled: unknown[] = [];

export const capture: HandleError = (error, { request }) => {
	handled.push({
		message: error instanceof Error ? error.message : String(error),
		url: request.url,
	});
};
