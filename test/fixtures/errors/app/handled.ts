import { handled } from "./tracker/index.ts";

/** Answers with each error that the routes file's `handleError` got. */
export function loader(): Response {
	return Response.json(handled);
}

/** One error for every request, as a module-level error is. */
const down = new Error("the item store is down");

let waiting: (() => void) | undefined;

/**
 * A resource route whose loader throws the same error on each request. With `?pair`, the first
 * request waits for the second, so both throw before either answers.
 */
export async function boom({ url }: { url: URL }): Promise<never> {
	if (url.searchParams.has("pair")) {
		if (waiting == null) {
			await new Promise<void>((resolve) => {
				waiting = resolve;
			});
		} else {
			waiting();
			waiting = undefined;
		}
	}
	throw down;
}
