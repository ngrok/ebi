import { handled } from "./tracker/index.ts";

/** Answers with each error that the routes file's `handleError` got. */
export function loader(): Response {
	return Response.json(handled);
}

/** One error for every request, as a module-level error is. */
const down = new Error("the item store is down");

/** A resource route whose loader throws the same error on each request. */
export function boom(): never {
	throw down;
}
